import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';

export class CryptoService {
  private readonly algorithm = 'aes-256-gcm';
  private cachedKey: Buffer | null = null;

  /**
   * Cifra um texto puro retornando o payload seguro codificado (iv:authTag:cipherHex).
   */
  public encrypt(plainText: string): string {
    const key = this.getOrDeriveKey();
    const iv = crypto.randomBytes(12); // 96 bits recomendado para AES-GCM
    const cipher = crypto.createCipheriv(this.algorithm, key, iv);

    let encrypted = cipher.update(plainText, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    const authTag = cipher.getAuthTag();

    return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted}`;
  }

  /**
   * Decifra o payload autenticado. Lança erro caso o texto tenha sido adulterado.
   */
  public decrypt(cipherPayload: string): string {
    const parts = cipherPayload.split(':');
    if (parts.length !== 3) {
      throw new Error('Payload criptográfico inválido. Esperado formato iv:authTag:encrypted');
    }

    const [ivHex, authTagHex, encryptedHex] = parts;
    const key = this.getOrDeriveKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');

    const decipher = crypto.createDecipheriv(this.algorithm, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');

    return decrypted;
  }

  /**
   * Obtém a chave simétrica de 256 bits, derivando do identificador de máquina
   * através de uma estratégia resiliente multi-camada com fallback para Docker e macOS/Windows.
   */
  public getOrDeriveKey(): Buffer {
    if (this.cachedKey) {
      return this.cachedKey;
    }

    const machineEntropy = this.getPlatformEntropy();
    const salt = this.getOrCreateLocalSalt();

    // Derivação PBKDF2 padronizada de 256 bits
    this.cachedKey = crypto.pbkdf2Sync(machineEntropy, salt, 100_000, 32, 'sha256');
    return this.cachedKey;
  }

  /**
   * Coleta a entropia nativa de máquina conforme o Sistema Operacional.
   */
  public getPlatformEntropy(): string {
    const platform = os.platform();

    // 1. Linux: /etc/machine-id ou /var/lib/dbus/machine-id
    if (platform === 'linux') {
      for (const candidate of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
        if (fs.existsSync(candidate)) {
          try {
            const id = fs.readFileSync(candidate, 'utf8').trim();
            if (id.length > 0) return id;
          } catch {
            // Permissão negada ou leitura falhou, avança para fallback
          }
        }
      }
    }

    // 2. macOS: IOPlatformUUID via ioreg
    if (platform === 'darwin') {
      try {
        const out = execSync("ioreg -rd1 -c IOPlatformExpertDevice | grep -E '(UUID)'", {
          encoding: 'utf8',
          timeout: 1000
        });
        const match = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
        if (match && match[1]) return match[1].trim();
      } catch {
        // Fallback
      }
    }

    // 3. Windows: MachineGuid via registry
    if (platform === 'win32') {
      try {
        const out = execSync(
          'reg query "HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography" /v MachineGuid',
          { encoding: 'utf8', timeout: 1000 }
        );
        const match = out.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/);
        if (match && match[1]) return match[1].trim();
      } catch {
        // Fallback
      }
    }

    // 4. Fallback Universal (Docker, WSL restrito ou BSD):
    // Combina hostname, homedir, username e primeiro MAC address de rede
    const nics = os.networkInterfaces();
    let macAddress = '00:00:00:00:00:00';
    for (const iface of Object.values(nics)) {
      if (iface) {
        const found = iface.find((item) => !item.internal && item.mac && item.mac !== '00:00:00:00:00:00');
        if (found) {
          macAddress = found.mac;
          break;
        }
      }
    }

    return crypto
      .createHash('sha256')
      .update(`${os.hostname()}:${os.homedir()}:${os.userInfo().username}:${macAddress}`)
      .digest('hex');
  }

  /**
   * Garante a persistência de um salt único de 16 bytes no diretório de configuração do usuário (~/.config/gch/.entropy).
   */
  private getOrCreateLocalSalt(): Buffer {
    const configDir = path.join(os.homedir(), '.config', 'gch');
    const saltFile = path.join(configDir, '.entropy');

    try {
      if (!fs.existsSync(configDir)) {
        fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
      }

      if (fs.existsSync(saltFile)) {
        return fs.readFileSync(saltFile);
      }

      const newSalt = crypto.randomBytes(16);
      fs.writeFileSync(saltFile, newSalt, { mode: 0o600 });
      return newSalt;
    } catch {
      // Fallback volátil em memória caso o filesystem seja somente leitura
      return Buffer.from('gch_entropy_static_salt_fallback_2026', 'utf8');
    }
  }
}
