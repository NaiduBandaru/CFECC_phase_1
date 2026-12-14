import makeWASocket, {
  DisconnectReason,
  useMultiFileAuthState,
  WASocket,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Session storage directory
const AUTH_DIR = path.resolve(__dirname, '../../../.data/whatsapp_auth');

export type WhatsAppConnectionStatus = 'DISCONNECTED' | 'SCAN_QR' | 'CONNECTING' | 'CONNECTED';

class BaileysGatewayService {
  private socket: WASocket | null = null;
  private qrCodeDataUrl: string | null = null;
  private connectionStatus: WhatsAppConnectionStatus = 'DISCONNECTED';
  private connectedPhone: string | null = null;
  private lastError: string | null = null;
  private isInitializing: boolean = false;
  private reconnectTimer: NodeJS.Timeout | null = null;

  constructor() {
    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
  }

  public getStatus() {
    return {
      status: this.connectionStatus,
      qrCode: this.qrCodeDataUrl,
      phone: this.connectedPhone,
      lastError: this.lastError,
    };
  }

  private clearAuthDir() {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
  }

  private cleanupSocket() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.ev.removeAllListeners('connection.update');
        this.socket.ev.removeAllListeners('creds.update');
        this.socket.end(undefined);
      } catch {
        // Ignore cleanup errors
      }
      this.socket = null;
    }
  }

  public async initialize(forceReset = false): Promise<void> {
    if (forceReset) {
      this.cleanupSocket();
      this.clearAuthDir();
      this.isInitializing = false;
      this.connectionStatus = 'DISCONNECTED';
      this.qrCodeDataUrl = null;
      this.connectedPhone = null;
      this.lastError = null;
    }

    if (this.isInitializing || this.connectionStatus === 'CONNECTED') {
      return;
    }

    this.cleanupSocket();
    this.isInitializing = true;
    this.connectionStatus = 'CONNECTING';
    this.lastError = null;

    try {
      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

      // Guard against slow/hanging version check with a 4s timeout fallback
      let waVersion: [number, number, number] | undefined;
      try {
        const versionResult = await Promise.race([
          fetchLatestBaileysVersion(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (versionResult && 'version' in versionResult) {
          waVersion = versionResult.version;
        }
      } catch {
        // Fallback to Baileys bundled default version
      }

      this.socket = makeWASocket({
        ...(waVersion ? { version: waVersion } : {}),
        auth: state,
        printQRInTerminal: false,
        syncFullHistory: false,
        connectTimeoutMs: 20000,
        qrTimeout: 45000,
        defaultQueryTimeoutMs: 20000,
      });

      this.socket.ev.on('creds.update', saveCreds);

      this.socket.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrCodeDataUrl = await QRCode.toDataURL(qr, { width: 300, margin: 2 });
            this.connectionStatus = 'SCAN_QR';
            this.isInitializing = false;
            this.lastError = null;
            console.log('[WhatsApp Gateway] 📲 New QR code ready for scanning in Settings.');
          } catch (err) {
            console.error('[WhatsApp Gateway] Error generating QR code image:', err);
          }
        }

        if (connection === 'close') {
          const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
          const reasonMsg = lastDisconnect?.error?.message || 'Connection closed';
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          const isRestartRequired = statusCode === DisconnectReason.restartRequired;
          const shouldReconnect = !isLoggedOut;

          if (isLoggedOut) {
            this.clearAuthDir();
          }

          this.connectionStatus = isRestartRequired ? 'CONNECTING' : 'DISCONNECTED';
          this.qrCodeDataUrl = null;
          this.connectedPhone = null;
          this.socket = null;
          this.isInitializing = false;
          this.lastError = isRestartRequired ? null : reasonMsg;

          console.log(
            `[WhatsApp Gateway] ⚠️ Connection closed (${statusCode ?? 'unknown'}). Reason: ${reasonMsg}. Reconnect: ${shouldReconnect}`
          );

          if (shouldReconnect) {
            const delay = isRestartRequired ? 1000 : 4000;
            this.reconnectTimer = setTimeout(() => {
              this.initialize();
            }, delay);
          }
        } else if (connection === 'open') {
          this.connectionStatus = 'CONNECTED';
          this.qrCodeDataUrl = null;
          this.isInitializing = false;
          this.lastError = null;

          const rawJid = this.socket?.user?.id || '';
          this.connectedPhone = rawJid.split(':')[0] || rawJid.split('@')[0];

          console.log(`[WhatsApp Gateway] ✅ Connected successfully as +${this.connectedPhone}!`);
        }
      });
    } catch (err: any) {
      this.isInitializing = false;
      this.connectionStatus = 'DISCONNECTED';
      this.lastError = err?.message || 'Failed to initialize WhatsApp gateway';
      console.error('[WhatsApp Gateway Initialization Error]:', err);
    }
  }

  public async logout(): Promise<void> {
    try {
      if (this.socket) {
        await this.socket.logout();
      }
    } catch {
      // Ignore
    } finally {
      this.socket = null;
      this.connectionStatus = 'DISCONNECTED';
      this.qrCodeDataUrl = null;
      this.connectedPhone = null;
      this.isInitializing = false;

      // Clean auth session directory
      if (fs.existsSync(AUTH_DIR)) {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }

      console.log('[WhatsApp Gateway] 🚪 Logged out and session cleared.');
    }
  }

  public async sendMessage(
    recipientPhone: string,
    messageText: string
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    if (this.connectionStatus !== 'CONNECTED' || !this.socket) {
      return {
        success: false,
        error: 'WhatsApp Gateway is not connected. Please scan the QR code in Settings.',
      };
    }

    try {
      // Clean phone number (e.g. 919848022338)
      let cleanPhone = recipientPhone.replace(/\D/g, '');
      if (cleanPhone.startsWith('0') && cleanPhone.length === 11) {
        cleanPhone = cleanPhone.substring(1);
      }
      if (cleanPhone.length === 10) {
        cleanPhone = `91${cleanPhone}`;
      }

      const jid = `${cleanPhone}@s.whatsapp.net`;

      const result = await this.socket.sendMessage(jid, { text: messageText });
      const messageId = result?.key?.id || `wa_bl_${Date.now()}`;

      return {
        success: true,
        messageId,
      };
    } catch (err: any) {
      console.error('[WhatsApp Gateway Send Error]:', err);
      return {
        success: false,
        error: err.message || 'Failed to dispatch WhatsApp message via Gateway',
      };
    }
  }
}

export const baileysGateway = new BaileysGatewayService();
