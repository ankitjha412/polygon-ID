## High-level architecture

This backend is a small, production-style service that demonstrates a Polygon ID–style decentralized identity flow using Node.js and Express.

- **API layer (`routes/`, `controllers/`)**
  - `identityRoutes.js` exposes REST endpoints under `/identity`.
  - `identityController.js` adapts HTTP requests into service calls and shapes responses.
- **Domain layer (`services/`)**
  - `polygonService.js` owns the identity lifecycle (create, read, authenticate, delete).
  - It integrates with the Polygon ID JS SDK (`@0xpolygonid/js-sdk`) for DID parsing/validation via `core.DID`.
  - It manages in-memory identity state and uses `authUtils` for cryptography and replay protection.
- **Utility layer (`utils/`)**
  - `authUtils.js` contains:
    - Ed25519 key generation and signing using `tweetnacl`.
    - iden3-style authentication message creation, validation, and replay protection.
    - Input validation schemas (using `joi`).
    - Structured logging via `pino`.
- **Application bootstrap (`src/app.js`)**
  - Wires Express, routes, logging middleware, and centralized error handling.

### Data flow

1. **Create identity**
   - `POST /identity/create` → `identityController.handleCreateIdentity` → `polygonService.createIdentity`.
   - `polygonService.createIdentity`:
     - Generates an Ed25519 key pair.
     - Builds a DID string (`did:polygonid:ed25519:<base64_public_key>`).
     - Validates DID syntax and parses it with Polygon ID `core.DID.parse`.
     - Stores `{ did, publicKey, createdAt }` in memory.
     - Returns `{ did, publicKey, privateKey, createdAt }` to the client (private key is **not stored** on the server).

2. **Get / delete identity**
   - `GET /identity/:did` and `DELETE /identity/:did` delegate to `polygonService.getIdentity` / `deleteIdentity`.
   - Both validate DID format, look up the in-memory registry, and respond with identity metadata or a standardized error.

3. **Authentication**
   - A client first obtains a challenge:
     - `POST /identity/challenge` with `{ did }` → `polygonService.createAuthenticationChallenge`.
     - Returns a mocked iden3-style message:
       - `{ id, type, challenge, domain, timestamp }`.
   - The client signs `challenge` with their **private key** (off-server) and calls:
     - `POST /identity/authenticate` with `{ did, iden3Message, signature }`.
   - `identityController.handleAuthenticateIdentity` validates the body, then:
     - `polygonService.authenticateIdentity`:
       - Validates DID / message structure.
       - Enforces timestamp freshness and single-use nonce to prevent replay.
       - Verifies the signature using the stored **public key**.
       - Logs the attempt and returns an authentication result or a standardized error.

### Error handling

- All business errors are raised as `Error` instances with:
  - `err.code` (e.g. `INVALID_DID`, `IDENTITY_NOT_FOUND`, `INVALID_SIGNATURE`).
  - `err.statusCode` (HTTP status).
- `src/app.js` hosts a global error handler that:
  - Logs a structured error event with `pino`.
  - Returns a normalized JSON error payload:
    - `{ "success": false, "error": { "code": "...", "message": "..." } }`.

### Logging

- The service uses `pino` with:
  - Pretty-printing in `NODE_ENV=development`.
  - JSON logs suitable for structured log ingestion in production.
- Key log events:
  - `identity_created`, `identity_deleted`.
  - `auth_challenge_created`.
  - `authentication_attempt` (success/failure).
  - `sdk_did_parse_failed` and `request_error` for diagnostics.

### Storage model and limitations

- Identities and challenges are stored **in memory only**:
  - **Identities**: `Map<did, { id, did, publicKey, createdAt }>`
  - **Challenges**: `Map<did:challenge, { did, createdAt }>`
- This is sufficient for demonstration and testing, but in production you would:
  - Persist identities (and optionally audit logs) in a database.
  - Use a durable cache (e.g. Redis) for replay protection.
  - Integrate a secure KMS or HSM for key management instead of returning private keys.

