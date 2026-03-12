const nacl = require('tweetnacl');

const privateKey = process.env.PRIVATE_KEY_BASE64;
const challenge = process.env.CHALLENGE;

if (!privateKey || !challenge) {
  console.error('Set PRIVATE_KEY_BASE64 and CHALLENGE env vars');
  process.exit(1);
}

const secretKey = Buffer.from(privateKey, 'base64');
const sig = nacl.sign.detached(Buffer.from(challenge, 'utf8'), secretKey);

console.log(Buffer.from(sig).toString('base64'));