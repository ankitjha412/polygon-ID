const express = require('express')
const {
  handleCreateIdentity,
  handleGetIdentity,
  handleDeleteIdentity,
  handleAuthenticateIdentity,
  handleCreateChallenge
} = require('../controllers/identityController')

const router = express.Router()

// POST /identity/create
router.post('/create', handleCreateIdentity)

// GET /identity/:did
router.get('/:did', handleGetIdentity)

// DELETE /identity/:did
router.delete('/:did', handleDeleteIdentity)

// POST /identity/authenticate
router.post('/authenticate', handleAuthenticateIdentity)

// Optional helper: POST /identity/challenge
// Generates a mocked iden3 authentication message for a DID.
router.post('/challenge', handleCreateChallenge)

module.exports = router

