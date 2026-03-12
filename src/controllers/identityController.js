const {
  createIdentity,
  getIdentity,
  deleteIdentity,
  authenticateIdentity,
  createAuthenticationChallenge
} = require('../services/polygonService')
const { validateAuthRequestBody } = require('../utils/authUtils')

async function handleCreateIdentity(req, res, next) {
  try {
    const identity = await createIdentity()
    res.status(201).json(identity)
  } catch (err) {
    next(err)
  }
}

async function handleGetIdentity(req, res, next) {
  try {
    const { did } = req.params
    const identity = await getIdentity({ did })
    res.json(identity)
  } catch (err) {
    next(err)
  }
}

async function handleDeleteIdentity(req, res, next) {
  try {
    const { did } = req.params
    const result = await deleteIdentity({ did })
    res.json({
      success: true,
      result
    })
  } catch (err) {
    next(err)
  }
}

async function handleAuthenticateIdentity(req, res, next) {
  try {
    const { did, iden3Message, signature } = validateAuthRequestBody(req.body)

    const result = await authenticateIdentity({ did, iden3Message, signature })

    res.json({
      success: true,
      result
    })
  } catch (err) {
    next(err)
  }
}

async function handleCreateChallenge(req, res, next) {
  try {
    const { did } = req.body || {}

    if (!did) {
      const error = new Error('DID is required to create a challenge.')
      error.code = 'MISSING_DID'
      error.statusCode = 400
      throw error
    }

    const challenge = await createAuthenticationChallenge({
      did,
      domain: req.body.domain
    })

    res.status(201).json({
      success: true,
      challenge
    })
  } catch (err) {
    next(err)
  }
}

module.exports = {
  handleCreateIdentity,
  handleGetIdentity,
  handleDeleteIdentity,
  handleAuthenticateIdentity,
  handleCreateChallenge
}

