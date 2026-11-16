import { describe, it, expect } from 'vitest';
import { CryptoService } from '../src/security/crypto.js';

describe('CryptoService (Lacuna 4)', () => {
  it('deve extrair entropia de máquina com sucesso e sem exceções', () => {
    const cryptoService = new CryptoService();
    const entropy = cryptoService.getPlatformEntropy();
    expect(entropy).toBeDefined();
    expect(typeof entropy).toBe('string');
    expect(entropy.length).toBeGreaterThan(0);
  });

  it('deve cifrar e decifrar com integridade AES-256-GCM', () => {
    const cryptoService = new CryptoService();
    const secretKey = 'sk-ant-api03-test-token-valid-2026';

    const encrypted = cryptoService.encrypt(secretKey);
    expect(encrypted).toContain(':');
    expect(encrypted).not.toBe(secretKey);

    const decrypted = cryptoService.decrypt(encrypted);
    expect(decrypted).toBe(secretKey);
  });

  it('deve lançar erro se o payload cifrado for adulterado', () => {
    const cryptoService = new CryptoService();
    const secret = 'minha-chave-secreta';
    const encrypted = cryptoService.encrypt(secret);

    const parts = encrypted.split(':');
    // Inverte o primeiro caractere do authTag de forma determinística
    const firstChar = parts[1][0];
    const corruptedChar = firstChar === 'a' ? 'b' : 'a';
    parts[1] = corruptedChar + parts[1].substring(1);
    const tampered = parts.join(':');

    expect(() => cryptoService.decrypt(tampered)).toThrow();
  });
});
