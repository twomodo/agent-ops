import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import type { SecretStorePort } from "@/core/ports"

const ALGORITHM = "aes-256-gcm"
const IV_LENGTH = 12
const PREFIX = "enc:v1:"

function deriveKey(rawKey: string): Buffer {
  if (!rawKey || rawKey.trim().length < 16) {
    throw new Error("ENCRYPTION_KEY must be at least 16 characters")
  }
  return createHash("sha256").update(rawKey, "utf8").digest()
}

export class AesGcmSecretStore implements SecretStorePort {
  private readonly key: Buffer

  constructor(rawKey: string) {
    this.key = deriveKey(rawKey)
  }

  async encrypt(plaintext: string): Promise<string> {
    const iv = randomBytes(IV_LENGTH)
    const cipher = createCipheriv(ALGORITHM, this.key, iv)
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
    const tag = cipher.getAuthTag()
    return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`
  }

  async decrypt(ciphertext: string): Promise<string> {
    if (!ciphertext.startsWith(PREFIX)) {
      throw new Error("Invalid encrypted secret format")
    }
    const parts = ciphertext.slice(PREFIX.length).split(":")
    if (parts.length !== 3 || !parts[0] || !parts[1] || parts[2] === undefined) {
      throw new Error("Malformed encrypted secret payload")
    }
    const iv = Buffer.from(parts[0], "base64")
    const tag = Buffer.from(parts[1], "base64")
    const data = Buffer.from(parts[2], "base64")

    const decipher = createDecipheriv(ALGORITHM, this.key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8")
  }
}
