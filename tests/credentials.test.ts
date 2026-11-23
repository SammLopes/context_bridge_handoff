import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { LayeredCredentialProvider } from '../src/security/credentials.provider.js';
import { CryptoService } from '../src/security/crypto.js';

describe('Fase 2: LayeredCredentialProvider', () => {
  let tmpConfigDir: string;
  let credsProvider: LayeredCredentialProvider;

  beforeEach(() => {
    tmpConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gch-creds-test-'));
    credsProvider = new LayeredCredentialProvider(new CryptoService(), tmpConfigDir);
  });

  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    fs.rmSync(tmpConfigDir, { recursive: true, force: true });
  });

  it('deve priorizar chaves vindas de variáveis de ambiente', async () => {
    process.env.GEMINI_API_KEY = 'env-gemini-key-123';
    const key = await credsProvider.getApiKey('gemini');
    expect(key).toBe('env-gemini-key-123');
  });

  it('deve salvar e carregar chave no arquivo cifrado local AES-256-GCM', async () => {
    await credsProvider.setApiKey('anthropic', 'sk-ant-test-stored-key');

    const key = await credsProvider.getApiKey('anthropic');
    expect(key).toBe('sk-ant-test-stored-key');
    expect(await credsProvider.hasValidKey('anthropic')).toBe(true);
  });

  it('deve retornar null para provedor sem chave cadastrada', async () => {
    const key = await credsProvider.getApiKey('non-existent');
    expect(key).toBeNull();
    expect(await credsProvider.hasValidKey('non-existent')).toBe(false);
  });
});
