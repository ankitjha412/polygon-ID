const express = require('express')
const dotenv = require('dotenv')
const identityRoutes = require('./routes/identityRoutes')
const { logger } = require('./utils/authUtils')

dotenv.config()

const app = express()

app.use(express.json())

// Simple request logging middleware
app.use((req, res, next) => {
  const start = Date.now()
  res.on('finish', () => {
    const durationMs = Date.now() - start
    logger.info(
      {
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs
      },
      'http_request'
    )
  })
  next()
})

app.use('/identity', identityRoutes)

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok' })
})

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: {
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.'
    }
  })
})

// Error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const statusCode = err.statusCode || 500
  const code = err.code || 'INTERNAL_SERVER_ERROR'
  const message =
    statusCode === 500
      ? 'An unexpected error occurred. Please try again later.'
      : err.message || 'Request failed.'

  logger.error(
    {
      err,
      statusCode,
      code,
      path: req.path,
      method: req.method
    },
    'request_error'
  )

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message
    }
  })
})

const port = process.env.PORT || 4000

if (require.main === module) {
  app.listen(port, () => {
    logger.info({ port }, 'server_started')
  })
}

module.exports = app

