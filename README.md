## Project Overview

This repository contains a small but production-style backend service that demonstrates a Polygon ID–style decentralized identity workflow implemented with:

- **Node.js + Express**
- **Polygon ID JS SDK (`@0xpolygonid/js-sdk`)** for DID parsing/validation
- **Ed25519 keys (`tweetnacl`)** for signing and verification

The service exposes REST APIs to:

- Create an identity
- Retrieve identity metadata
- Generate a mocked iden3-style authentication challenge
- Authenticate an identity by verifying a signature over a challenge
- Delete an identity

The implementation focuses on **clean architecture**, **explicit security considerations**, and **consistent error handling**.

---

## Architecture explanation

### Layers

- **API layer**
  - `src/routes/identityRoutes.js` – Defines the `/identity` REST endpoints.
  - `src/controllers/identityController.js` – Translates HTTP requests into service calls and shapes JSON responses.
- **Service (domain) layer**
  - `src/services/polygonService.js` – Core business logic:
    - Identity lifecycle (create, read, authenticate, delete).
    - DID construction and validation (via `@0xpolygonid/js-sdk` `core.DID.parse`).
    - Integration with cryptographic helpers and replay protection.
- **Utility layer**
  - `src/utils/authUtils.js` – Contains:
    - Ed25519 key generation and signing (`tweetnacl`).
    - Mock iden3-style authentication message creation and validation.
    - Replay attack protection helpers.
    - Input validation with `joi`.
    - Structured logging with `pino`.
- **Application bootstrap**
  - `src/app.js` – Initializes Express, loads environment variables, registers middleware, routes, and global error handling.

### Folder structure

```text
project-root
│
├── src
│   ├── controllers
│   │     identityController.js
│   │
│   ├── services
│   │     polygonService.js
│   │
│   ├── routes
│   │     identityRoutes.js
│   │
│   ├── utils
│   │     authUtils.js
│   │
│   └── app.js
│
├── README.md
├── package.json
├── .env.example
└── architecture.md
```

---

## Polygon ID authentication flow

This project implements a simplified Polygon ID–style authentication flow using:

- A DID constructed from the identity’s public key.
- A mocked iden3-style authentication message containing a nonce and timestamp.
- Ed25519 signatures for authentication.

### High-level flow

1. **User creates identity**
   - `POST /identity/create`
   - Server generates an Ed25519 key pair and constructs a DID:
     - `did:polygonid:ed25519:<base64url_public_key>` (URL-safe base64 without `+`, `/`, `=`)
   - The server validates the DID with Polygon ID `core.DID.parse`.
   - The server stores:
     - `{ did, publicKey, createdAt }` in memory.
   - The server returns:
     - `{ did, publicKey, privateKey, createdAt }`
     - **Private key is never stored on the server.**

2. **System (issuer) sends iden3Message challenge**
   - `POST /identity/challenge` with `{ did }`
   - Server returns:

```json
{
  "success": true,
  "challenge": {
    "id": "uuid",
    "type": "iden3_authentication_request",
    "challenge": "random_nonce",
    "domain": "veritrustx.com",
    "timestamp": "..."
  }
}
```

3. **User signs challenge using private key**
   - On the client side (e.g. wallet, frontend), the user signs `challenge` using the private key from step 1:
   - Signature = `Ed25519Sign(privateKey, challenge)`

4. **Client calls authenticate endpoint**
   - `POST /identity/authenticate` with:

```json
{
  "did": "did:polygonid:ed25519:...",
  "iden3Message": {
    "id": "uuid",
    "type": "iden3_authentication_request",
    "challenge": "random_nonce",
    "domain": "veritrustx.com",
    "timestamp": "..."
  },
  "signature": "base64_signature"
}
```

5. **Server verifies authentication**
   - Validates DID format and existence.
   - Validates `iden3Message` structure:
     - `id`, `type`, `challenge`, `domain`, `timestamp`.
   - Enforces:
     - Challenge timestamp is within a configured freshness window.
     - Each `(did, challenge)` pair can only be used once (replay protection).
   - Verifies the signature using the stored `publicKey`.

6. **Authentication result is returned**

```json
{
  "success": true,
  "result": {
    "authenticated": true,
    "did": "did:polygonid:ed25519:...",
    "challengeId": "uuid",
    "authenticatedAt": "..."
  }
}
```

---

## Architecture diagram

```mermaid
flowchart TD
    Client -->|HTTP| IdentityRoutes[/identityRoutes.js/]
    IdentityRoutes --> IdentityController[/identityController.js/]
    IdentityController --> PolygonService[/polygonService.js/]
    PolygonService -->|DID validation| PolygonIDSDK[[@0xpolygonid/js-sdk core.DID]]
    PolygonService --> AuthUtils[/authUtils.js/]
    AuthUtils -->|sign/verify| Crypto[tweetnacl (Ed25519)]
    AuthUtils --> Logger[pino logger]

    PolygonService --> InMemoryStore[(In-memory identity + challenge store)]
```

---

## Authentication sequence diagram

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Backend (Express)
    participant PS as polygonService
    participant AU as authUtils

    Note over C,S: Identity creation
    C->>S: POST /identity/create
    S->>PS: createIdentity()
    PS->>AU: generateKeyPair()
    AU-->>PS: { publicKey, privateKey }
    PS->>PS: build DID + store {did, publicKey}
    PS-->>S: { did, publicKey, privateKey, createdAt }
    S-->>C: 201 Created (identity)

    Note over C,S: Challenge request
    C->>S: POST /identity/challenge { did }
    S->>PS: createAuthenticationChallenge(did)
    PS->>AU: createIden3AuthMessage()
    AU-->>PS: iden3Message
    PS-->>S: challenge
    S-->>C: 201 Created (iden3Message)

    Note over C: Client signs challenge<br/>with private key (off-server)

    Note over C,S: Authentication
    C->>S: POST /identity/authenticate { did, iden3Message, signature }
    S->>PS: authenticateIdentity()
    PS->>AU: enforceChallengeFreshness()
    AU-->>PS: validated message or error
    PS->>AU: verifySignature(publicKey, challenge, signature)
    AU-->>PS: boolean (isValid)
    PS-->>S: auth result
    S-->>C: 200 OK / error
```

---

## Setup instructions

### Prerequisites

- Node.js 18+ (recommended)
- npm or yarn

### Install dependencies

```bash
npm install
```

### Configure environment

Copy `.env.example` to `.env` and adjust if needed:

```bash
cp .env.example .env
```

Key variables:

- `PORT` – HTTP port to bind (default: `4000`).
- `AUTH_DOMAIN` – Domain value embedded into mocked iden3 messages (default: `veritrustx.com`).
- `AUTH_CHALLENGE_MAX_AGE_MS` – Max age of authentication challenges in ms (default: 300000 = 5 minutes).

### Run the service

Development:

```bash
npm run dev
```

Production-style:

```bash
npm start
```

The server will start on `http://localhost:<PORT>` (default `4000`).

---

## Environment variables

See `.env.example`:

- `NODE_ENV` – `development` or `production`.
- `PORT` – Express server port.
- `RPC_URL` – Polygon RPC endpoint (Amoy testnet by default).
- `CONTRACT_ADDRESS` – Polygon ID on-chain state contract address.
- `CHAIN_ID` – EVM chain ID used by the Polygon ID SDK (default `80002` for Amoy).
- `AUTH_DOMAIN` – Domain placed into iden3 messages.
- `AUTH_CHALLENGE_MAX_AGE_MS` – Allowed age for authentication challenges in milliseconds.
- `LOG_LEVEL` – pino log level (`info`, `debug`, etc.).

---

## API documentation

Base URL: `http://localhost:4000`

### 1. Create Identity

**Endpoint**

- `POST /identity/create`

**Request body**

- No body required.

**Success response (201)**

```json
{
  "did": "did:polygonid:ed25519:...",
  "publicKey": "BASE64_PUBLIC_KEY",
  "privateKey": "BASE64_PRIVATE_KEY",
  "createdAt": "2026-03-12T10:00:00.000Z"
}
```

> **Note:** The `privateKey` is returned only once and is **never stored** on the server. Clients must persist it securely.

---

### 2. Get Identity

**Endpoint**

- `GET /identity/:did`

**Success response (200)**

```json
{
  "id": "uuid",
  "did": "did:polygonid:ed25519:...",
  "publicKey": "BASE64_PUBLIC_KEY",
  "createdAt": "2026-03-12T10:00:00.000Z"
}
```

**Errors**

- `INVALID_DID` – The DID format is invalid.
- `IDENTITY_NOT_FOUND` – No identity found for this DID.

---

### 3. Generate Authentication Challenge (Mocked iden3 message)

**Endpoint**

- `POST /identity/challenge`

**Request body**

```json
{
  "did": "did:polygonid:ed25519:...",
  "domain": "veritrustx.com"
}
```

`domain` is optional; defaults to `AUTH_DOMAIN`.

**Success response (201)**

```json
{
  "success": true,
  "challenge": {
    "id": "uuid",
    "type": "iden3_authentication_request",
    "challenge": "random_nonce",
    "domain": "veritrustx.com",
    "timestamp": "2026-03-12T10:05:00.000Z"
  }
}
```

**Errors**

- `MISSING_DID` – DID missing from the request body.
- `INVALID_DID` – Invalid DID format.
- `IDENTITY_NOT_FOUND` – Unknown DID.

---

### 4. Authenticate Identity

**Endpoint**

- `POST /identity/authenticate`

**Request body**

```json
{
  "did": "did:polygonid:ed25519:...",
  "iden3Message": {
    "id": "uuid",
    "type": "iden3_authentication_request",
    "challenge": "random_nonce",
    "domain": "veritrustx.com",
    "timestamp": "2026-03-12T10:05:00.000Z"
  },
  "signature": "BASE64_SIGNATURE"
}
```

`iden3Message` can also be a JSON string; the server will parse and validate it.

**Success response (200)**

```json
{
  "success": true,
  "result": {
    "authenticated": true,
    "did": "did:polygonid:ed25519:...",
    "challengeId": "uuid",
    "authenticatedAt": "2026-03-12T10:06:00.000Z"
  }
}
```

**Errors**

- `INVALID_AUTH_REQUEST` – Missing or invalid fields in the request payload.
- `INVALID_DID` – DID format invalid.
- `IDENTITY_NOT_FOUND` – Unknown DID.
- `MALFORMED_IDEN3_MESSAGE` – iden3Message structure invalid.
- `INVALID_CHALLENGE_TIMESTAMP` – Timestamp cannot be parsed.
- `EXPIRED_CHALLENGE` – Challenge timestamp is outside allowed window.
- `REPLAY_ATTACK` – (did, challenge) pair was already used.
- `INVALID_SIGNATURE` – Signature does not verify against DID’s public key.

---

### 5. Delete Identity

**Endpoint**

- `DELETE /identity/:did`

**Success response (200)**

```json
{
  "success": true,
  "result": {
    "deleted": true
  }
}
```

**Errors**

- `INVALID_DID` – Invalid DID format.
- `IDENTITY_NOT_FOUND` – Identity does not exist.

---

## Security considerations

### 1. Private key protection

- The backend **never stores private keys**:
  - On identity creation, the private key is generated and returned to the caller once.
  - Only the DID, public key, and metadata are stored in memory.
- For a production system, recommended hardening includes:
  - Use a secure client wallet (e.g. browser extension or mobile wallet) to store keys.
  - Do not send private keys over the network once generated.
  - If the server must generate keys, store them in a **KMS/HSM** and never expose them in responses.

### 2. Replay attack protection

- Every authentication message contains:
  - `challenge` (random nonce).
  - `timestamp` (ISO string).
- On authentication:
  - The server enforces a configurable freshness window via `AUTH_CHALLENGE_MAX_AGE_MS`.
  - Each `(did, challenge)` combination can be used **only once**:
    - Replay attempts result in `REPLAY_ATTACK` errors.
  - Challenges are tracked in an in-memory `Map`; production systems should move this to a durable cache like Redis.

### 3. Signature verification

- Signatures are generated and verified using Ed25519 (`tweetnacl`):
  - `signMessage(privateKey, challenge)` – used by the client (off-server).
  - `verifySignature(publicKey, challenge, signature)` – performed on the backend.
- Verification is strict:
  - Any decoding/parsing errors lead to a failed verification and an `INVALID_SIGNATURE` response.

### 4. Input validation

- All endpoints validate input using `joi`:
  - DID format (`did:<method>:<id>`).
  - iden3Message structure (id, type, challenge, domain, timestamp).
  - Required properties for authentication.
- Invalid inputs return a `400` response with a structured error payload.

### 5. Secure transport

- The code assumes TLS termination is configured:
  - In production, run behind HTTPS (e.g. via a reverse proxy or cloud load balancer).
  - Never expose this API over plaintext HTTP on untrusted networks.

---

## Error handling strategy

- All errors are normalized to the following JSON shape:

```json
{
  "success": false,
  "error": {
    "code": "INVALID_DID",
    "message": "The provided DID is invalid."
  }
}
```

- Business logic functions throw `Error` objects with:
  - `err.code` – Machine-readable error code.
  - `err.statusCode` – HTTP status.
- The global error middleware in `src/app.js`:
  - Logs the error via `pino`.
  - Hides low-level details behind user-friendly messages for 5xx errors.

---

## Example requests using curl

### 1. Create identity

```bash
curl -X POST http://localhost:4000/identity/create \
  -H "Content-Type: application/json"
```

### 2. Get identity

```bash
curl -X GET "http://localhost:4000/identity/<DID>" \
  -H "Accept: application/json"
```

Replace `<DID>` with the actual DID from the create response (URL-encoded if necessary).

### 3. Create authentication challenge

```bash
curl -X POST http://localhost:4000/identity/challenge \
  -H "Content-Type: application/json" \
  -d '{
    "did": "did:polygonid:ed25519:...",
    "domain": "veritrustx.com"
  }'
```

### 4. Authenticate identity (server-side demo)

To test the full flow with curl only, you can use Node.js to sign the challenge using the private key returned from `/identity/create`. A minimal Node snippet:

```bash
node - << 'EOF'
const nacl = require('tweetnacl')

const privateKey = process.env.PRIVATE_KEY_BASE64
const challenge = process.env.CHALLENGE

const secretKey = Buffer.from(privateKey, 'base64')
const sig = nacl.sign.detached(Buffer.from(challenge, 'utf8'), secretKey)

console.log(Buffer.from(sig).toString('base64'))
EOF
```

Then call:

```bash
curl -X POST http://localhost:4000/identity/authenticate \
  -H "Content-Type: application/json" \
  -d '{
    "did": "did:polygonid:ed25519:...",
    "iden3Message": {
      "id": "uuid-from-challenge",
      "type": "iden3_authentication_request",
      "challenge": "nonce-from-challenge",
      "domain": "veritrustx.com",
      "timestamp": "timestamp-from-challenge"
    },
    "signature": "BASE64_SIGNATURE"
  }'
```

### 5. Delete identity

```bash
curl -X DELETE "http://localhost:4000/identity/<DID>" \
  -H "Accept: application/json"
```

---

## Notes and possible extensions

- Persist identities and challenges in a real database / cache.
- Replace Ed25519 with BabyJubJub keys and signatures directly from Polygon ID KMS for end-to-end protocol compliance.
- Expose additional Polygon ID flows (credential issuance, zk-proof generation) using the same layered architecture.

