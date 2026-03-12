const crypto = require('crypto')
const Joi = require('joi')
const nacl = require('tweetnacl')
const { v4: uuidv4 } = require('uuid')
const pino = require('pino')

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  transport:
    process.env.NODE_ENV === 'development'
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard'
          }
        }
      : undefined
})

// In-memory replay protection store: challenge -> { did, createdAt }
const challenges = new Map()

function generateKeyPair() {
  const keyPair = nacl.sign.keyPair()

  return {
    publicKey: Buffer.from(keyPair.publicKey).toString('base64'),
    privateKey: Buffer.from(keyPair.secretKey).toString('base64')
  }
}

function signMessage({ privateKey, message }) {
  if (!privateKey) throw new Error('Missing private key for signing.')
  if (!message) throw new Error('Missing message to sign.')

  const secretKey = Buffer.from(privateKey, 'base64')
  const messageBytes = Buffer.from(message, 'utf8')

  const signatureBytes = nacl.sign.detached(messageBytes, secretKey)
  return Buffer.from(signatureBytes).toString('base64')
}

function verifySignature({ publicKey, message, signature }) {
  if (!publicKey || !message || !signature) return false

  try {
    const publicKeyBytes = Buffer.from(publicKey, 'base64')
    const messageBytes = Buffer.from(message, 'utf8')
    const signatureBytes = Buffer.from(signature, 'base64')

    return nacl.sign.detached.verify(messageBytes, signatureBytes, publicKeyBytes)
  } catch (err) {
    logger.warn({ err }, 'signature_verification_exception')
    return false
  }
}

function generateNonce() {
  return crypto.randomBytes(16).toString('hex')
}

function createIden3AuthMessage({ domain }) {
  const nonce = generateNonce()
  const timestamp = new Date().toISOString()

  return {
    id: uuidv4(),
    type: 'iden3_authentication_request',
    challenge: nonce,
    domain,
    timestamp
  }
}

function validateDidFormat(did) {
  const schema = Joi.string()
    .pattern(/^did:[a-z0-9]+:[a-zA-Z0-9:._-]+$/)
    .required()

  const { error } = schema.validate(did)
  return !error
}

function validateIden3Message(message) {
  const schema = Joi.object({
    id: Joi.string().uuid().required(),
    type: Joi.string()
      .valid('iden3_authentication_request')
      .required(),
    challenge: Joi.string().min(16).required(),
    domain: Joi.string().min(3).required(),
    timestamp: Joi.string().isoDate().required()
  }).required()

  const { error, value } = schema.validate(message)
  if (error) {
    const err = new Error('Malformed iden3Message.')
    err.code = 'MALFORMED_IDEN3_MESSAGE'
    err.statusCode = 400
    throw err
  }

  return value
}

function validateAuthRequestBody(body) {
  const schema = Joi.object({
    did: Joi.string().required(),
    iden3Message: Joi.alternatives(
      Joi.string(),
      Joi.object({
        id: Joi.string().uuid().required(),
        type: Joi.string().required(),
        challenge: Joi.string().required(),
        domain: Joi.string().required(),
        timestamp: Joi.string().required()
      })
    ).required(),
    signature: Joi.string().required()
  })

  const { error, value } = schema.validate(body)
  if (error) {
    const err = new Error('Invalid authentication request payload.')
    err.code = 'INVALID_AUTH_REQUEST'
    err.statusCode = 400
    throw err
  }

  return value
}

function enforceChallengeFreshness({ did, iden3Message }) {
  const maxAgeMs = Number(process.env.AUTH_CHALLENGE_MAX_AGE_MS || 5 * 60 * 1000)

  const parsed = validateIden3Message(iden3Message)
  const timestampMs = Date.parse(parsed.timestamp)
  if (Number.isNaN(timestampMs)) {
    const err = new Error('Invalid challenge timestamp.')
    err.code = 'INVALID_CHALLENGE_TIMESTAMP'
    err.statusCode = 400
    throw err
  }

  const ageMs = Date.now() - timestampMs
  if (ageMs < 0 || ageMs > maxAgeMs) {
    const err = new Error('Expired authentication challenge.')
    err.code = 'EXPIRED_CHALLENGE'
    err.statusCode = 400
    throw err
  }

  const replayKey = `${did}:${parsed.challenge}`
  if (challenges.has(replayKey)) {
    const err = new Error('Replay attack detected for this challenge.')
    err.code = 'REPLAY_ATTACK'
    err.statusCode = 409
    throw err
  }

  challenges.set(replayKey, { did, createdAt: new Date().toISOString() })

  return parsed
}

module.exports = {
  logger,
  generateKeyPair,
  signMessage,
  verifySignature,
  createIden3AuthMessage,
  validateDidFormat,
  validateIden3Message,
  validateAuthRequestBody,
  enforceChallengeFreshness
}

