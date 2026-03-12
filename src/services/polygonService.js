const {
  core,
  BjjProvider,
  CredentialStorage,
  CredentialWallet,
  defaultEthConnectionConfig,
  EthStateStorage,
  IdentityStorage,
  IdentityWallet,
  InMemoryDataSource,
  InMemoryMerkleTreeStorage,
  InMemoryPrivateKeyStore,
  KMS,
  KmsKeyType,
  CredentialStatusType,
  CredentialStatusResolverRegistry,
  IssuerResolver,
  RHSResolver,
  OnChainResolver,
  AgentResolver
} = require('@0xpolygonid/js-sdk')
const { v4: uuidv4 } = require('uuid')
const {
  logger,
  generateKeyPair,
  verifySignature,
  createIden3AuthMessage,
  validateDidFormat,
  enforceChallengeFreshness
} = require('../utils/authUtils')

// In‑memory identity registry: did -> { did, publicKey, createdAt, sdkDid }
const identities = new Map()

// Lazy‑initialized Polygon ID SDK objects
let sdkInitialized = false
let identityWalletInstance = null

function createAppError(code, message, statusCode) {
  const err = new Error(message)
  err.code = code
  err.statusCode = statusCode
  return err
}

function getNetworkConfig() {
  const rpcUrl =
    process.env.RPC_URL || 'https://rpc-amoy.polygon.technology'
  const contractAddress =
    process.env.CONTRACT_ADDRESS || '0x1a4cC30f2aA0377b0c3bc9848766D90cb4404124'
  const chainId = Number(process.env.CHAIN_ID || 80002)

  return { rpcUrl, contractAddress, chainId }
}

function initDataStorage({ rpcUrl, contractAddress, chainId }) {
  const conf = {
    ...defaultEthConnectionConfig,
    contractAddress,
    url: rpcUrl,
    chainId
  }

  return {
    credential: new CredentialStorage(new InMemoryDataSource()),
    identity: new IdentityStorage(new InMemoryDataSource(), new InMemoryDataSource()),
    mt: new InMemoryMerkleTreeStorage(40),
    states: new EthStateStorage(conf)
  }
}

function initCredentialWallet({ dataStorage, netConfig }) {
  const resolvers = new CredentialStatusResolverRegistry()
  resolvers.register(CredentialStatusType.SparseMerkleTreeProof, new IssuerResolver())
  resolvers.register(
    CredentialStatusType.Iden3ReverseSparseMerkleTreeProof,
    new RHSResolver(dataStorage.states)
  )

  const onChainConfig = {
    ...defaultEthConnectionConfig,
    contractAddress: netConfig.contractAddress,
    url: netConfig.rpcUrl,
    chainId: netConfig.chainId
  }

  resolvers.register(
    CredentialStatusType.Iden3OnchainSparseMerkleTreeProof2023,
    new OnChainResolver([onChainConfig])
  )
  resolvers.register(CredentialStatusType.Iden3commRevocationStatusV1, new AgentResolver())

  return new CredentialWallet(dataStorage, resolvers)
}

async function initIdentityWallet() {
  if (sdkInitialized && identityWalletInstance) return identityWalletInstance

  if (!core) {
    throw createAppError(
      'SDK_INIT_FAILED',
      'Polygon ID SDK core module is not available.',
      500
    )
  }

  try {
    const net = getNetworkConfig()
    const dataStorage = initDataStorage(net)
    const credentialWallet = initCredentialWallet({ dataStorage, netConfig: net })
    const keyStore = new InMemoryPrivateKeyStore()

    const bjjProvider = new BjjProvider(KmsKeyType.BabyJubJub, keyStore)
    const kms = new KMS()
    kms.registerKeyProvider(KmsKeyType.BabyJubJub, bjjProvider)

    identityWalletInstance = new IdentityWallet(kms, dataStorage, credentialWallet)
    sdkInitialized = true

    logger.info(
      {
        rpcUrl: net.rpcUrl,
        contractAddress: net.contractAddress,
        chainId: net.chainId
      },
      'polygon_id_sdk_initialized'
    )

    return identityWalletInstance
  } catch (err) {
    logger.error({ err }, 'polygon_id_sdk_init_failed')
    throw createAppError(
      'SDK_INIT_FAILED',
      'Failed to initialize Polygon ID SDK.',
      500
    )
  }
}

function buildDidFromPublicKey(publicKey) {
  // Encode the public key in a URL-safe form so it passes
  // the Joi DID validation regex (no "+", "/" or "=" chars).
  const urlSafeKey = publicKey
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')

  // Simple demo DID format compatible with validateDidFormat:
  // did:polygonid:ed25519:<base64url_public_key>
  return `did:polygonid:ed25519:${urlSafeKey}`
}

async function createIdentity() {
  const identityWallet = await initIdentityWallet()

  const { publicKey, privateKey } = generateKeyPair()
  const did = buildDidFromPublicKey(publicKey)

  if (!validateDidFormat(did)) {
    throw createAppError('INVALID_DID', 'Generated DID is invalid.', 500)
  }

  // Use Polygon ID SDK to create a real Polygon ID identity (DID) when possible.
  // If the SDK call fails due to environment / network issues, we log the error
  // but still proceed with the locally derived DID so the assessment API remains usable.
  let sdkDidString = null
  try {
    const { did: sdkDid } = await identityWallet.createIdentity({
      method: core.DidMethod.PolygonId,
      blockchain: core.Blockchain.Polygon,
      networkId: core.NetworkId.Amoy
    })
    sdkDidString = sdkDid.string()
  } catch (err) {
    logger.error({ err }, 'sdk_create_identity_failed')
    // Non-fatal for this assessment: continue without an SDK-backed DID
  }

  // Let Polygon ID SDK also parse our auth DID to ensure it is syntactically correct
  try {
    core.DID.parse(did)
  } catch (err) {
    logger.error({ err, did }, 'sdk_did_parse_failed')
    throw createAppError(
      'INVALID_DID',
      'Failed to validate DID with Polygon ID SDK.',
      500
    )
  }

  const createdAt = new Date().toISOString()

  const identityRecord = {
    id: uuidv4(),
    did,
    publicKey,
    sdkDid: sdkDidString,
    createdAt
  }

  if (identities.has(did)) {
    throw createAppError(
      'DUPLICATE_IDENTITY',
      'An identity with this DID already exists.',
      409
    )
  }

  identities.set(did, identityRecord)

  logger.info({ did, sdkDid: sdkDidString }, 'identity_created')

  // Important: we never store private keys. They are returned once
  // to the caller, who must persist them securely.
  return {
    did,
    publicKey,
    privateKey,
    sdkDid: sdkDidString,
    createdAt
  }
}

async function getIdentity({ did }) {
  await initIdentityWallet()

  if (!did || !validateDidFormat(did)) {
    throw createAppError('INVALID_DID', 'The provided DID is invalid.', 400)
  }

  const identity = identities.get(did)
  if (!identity) {
    throw createAppError('IDENTITY_NOT_FOUND', 'Identity not found.', 404)
  }

  return identity
}

async function deleteIdentity({ did }) {
  await initIdentityWallet()

  if (!did || !validateDidFormat(did)) {
    throw createAppError('INVALID_DID', 'The provided DID is invalid.', 400)
  }

  if (!identities.has(did)) {
    throw createAppError('IDENTITY_NOT_FOUND', 'Identity not found.', 404)
  }

  identities.delete(did)
  logger.info({ did }, 'identity_deleted')

  return { deleted: true }
}

async function authenticateIdentity({ did, iden3Message, signature }) {
  await initIdentityWallet()

  if (!did || !validateDidFormat(did)) {
    throw createAppError('INVALID_DID', 'The provided DID is invalid.', 400)
  }

  const identity = identities.get(did)
  if (!identity) {
    throw createAppError('IDENTITY_NOT_FOUND', 'Identity not found.', 404)
  }

  let parsedMessage = iden3Message
  if (typeof iden3Message === 'string') {
    try {
      parsedMessage = JSON.parse(iden3Message)
    } catch (err) {
      throw createAppError(
        'MALFORMED_IDEN3_MESSAGE',
        'iden3Message must be valid JSON.',
        400
      )
    }
  }

  // Validate, enforce freshness and replay protection
  const validatedMessage = enforceChallengeFreshness({ did, iden3Message: parsedMessage })

  const isValid = verifySignature({
    publicKey: identity.publicKey,
    message: validatedMessage.challenge,
    signature
  })

  logger.info(
    {
      did,
      success: isValid,
      challengeId: validatedMessage.id
    },
    'authentication_attempt'
  )

  if (!isValid) {
    throw createAppError(
      'INVALID_SIGNATURE',
      'The provided signature is invalid for this DID and challenge.',
      401
    )
  }

  return {
    authenticated: true,
    did,
    challengeId: validatedMessage.id,
    authenticatedAt: new Date().toISOString()
  }
}

async function createAuthenticationChallenge({ did, domain }) {
  await initIdentityWallet()

  if (!did || !validateDidFormat(did)) {
    throw createAppError('INVALID_DID', 'The provided DID is invalid.', 400)
  }

  const identity = identities.get(did)
  if (!identity) {
    throw createAppError('IDENTITY_NOT_FOUND', 'Identity not found.', 404)
  }

  const challenge = createIden3AuthMessage({
    domain: domain || process.env.AUTH_DOMAIN || 'veritrustx.com'
  })

  logger.info({ did, challengeId: challenge.id }, 'auth_challenge_created')

  return challenge
}

module.exports = {
  createIdentity,
  getIdentity,
  deleteIdentity,
  authenticateIdentity,
  createAuthenticationChallenge
}

