import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CryptoService } from './crypto.js';

export class LayeredCredentialProvider {
  private readonly configDir: string;
  private readonly credsFilePath: string;

  constructor(
    private readonly cryptoService: CryptoService = new CryptoService(),
    customConfigDir?: string
  ) {
    this.configDir = customConfigDir || path.join(os.homedir(), '.config', 'gch');
    this.credsFilePath = path.join(this.configDir, 'credentials.enc');
  }

  public async getApiKey(providerName: string): Promise<string | null> {
    const normalized = providerName.toLowerCase();

    // 1. Variáveis de ambiente
    if (normalized === 'gemini' && process.env.GEMINI_API_KEY) {
      return process.env.GEMINI_API_KEY.trim();
    }
    if (normalized === 'anthropic' && process.env.ANTHROPIC_API_KEY) {
      return process.env.ANTHROPIC_API_KEY.trim();
    }

    // 2. Arquivo cifrado local
    const localStore = this.readLocalEncryptedStore();
    if (localStore[normalized]) {
      return localStore[normalized];
    }

    return null;
  }

  public async setApiKey(providerName: string, apiKey: string): Promise<void> {
    const normalized = providerName.toLowerCase();
    const localStore = this.readLocalEncryptedStore();
    localStore[normalized] = apiKey.trim();
    this.writeLocalEncryptedStore(localStore);
  }

  public async hasValidKey(providerName: string): Promise<boolean> {
    const key = await this.getApiKey(providerName);
    return typeof key === 'string' && key.length > 0;
  }

  private readLocalEncryptedStore(): Record<string, string> {
    if (!fs.existsSync(this.credsFilePath)) {
      return {};
    }
    try {
      const encryptedPayload = fs.readFileSync(this.credsFilePath, 'utf8').trim();
      if (!encryptedPayload) return {};
      const decryptedJson = this.cryptoService.decrypt(encryptedPayload);
      return JSON.parse(decryptedJson);
    } catch {
      return {};
    }
  }

  private writeLocalEncryptedStore(store: Record<string, string>): void {
    if (!fs.existsSync(this.configDir)) {
      fs.mkdirSync(this.configDir, { recursive: true, mode: 0o700 });
    }
    const plainJson = JSON.stringify(store);
    const encryptedPayload = this.cryptoService.encrypt(plainJson);
    fs.writeFileSync(this.credsFilePath, encryptedPayload, { mode: 0o600 });
  }
}
