import assert from "node:assert/strict"
import test from "node:test"
import { AesGcmSecretStore } from "./aes-gcm"

test("AesGcmSecretStore encrypts and decrypts secrets with unique IVs", async () => {
  const store = new AesGcmSecretStore("test-encryption-key-at-least-16-chars")
  const a = await store.encrypt("ghp_super_secret_token")
  const b = await store.encrypt("ghp_super_secret_token")

  assert.notEqual(a, b)
  assert.ok(a.startsWith("enc:v1:"))
  assert.equal(await store.decrypt(a), "ghp_super_secret_token")
  assert.equal(await store.decrypt(b), "ghp_super_secret_token")
})

test("AesGcmSecretStore rejects tampered ciphertext and short keys", async () => {
  assert.throws(() => new AesGcmSecretStore("short"), /at least 16/)
  const store = new AesGcmSecretStore("test-encryption-key-at-least-16-chars")
  const enc = await store.encrypt("secret")
  const tampered = `${enc.slice(0, -2)}AA`
  await assert.rejects(() => store.decrypt(tampered))
})
