export interface EncryptedHeaderSniffResult {
  isEncrypted: boolean;
  signature: string | null;
  reason: string | null;
}

interface HeaderRule {
  id: string;
  label: string;
  match: (head: Buffer) => boolean;
}

const ASCII_PREFIX_SIGNATURES: ReadonlyArray<{ id: string; label: string; prefix: string }> = [
  { id: 'ESAFENET_CDG', label: 'EsafeNet/CDG 终端透明加密头', prefix: 'ESAFENET' },
  { id: 'CDG_HEADER', label: 'CDG 终端加密文件头', prefix: 'CDG\0' },
  { id: 'IPGUARD_DRM', label: 'IP-guard 终端加密头', prefix: 'IPGUARD' },
  { id: 'SKYGUARD_DRM', label: 'SkyGuard 终端加密头', prefix: 'SKYGUARD' },
  { id: 'PING32_DRM', label: 'Ping32 终端加密头', prefix: 'PING32' },
  { id: 'ZGUARD_DRM', label: 'ZGuard 终端加密头', prefix: 'ZGUARD' },
  { id: 'DG_ENC_DRM', label: 'DG 终端透明加密头', prefix: 'DG_ENC' },
  { id: 'SECFILE_DRM', label: '通用终端加密头 (SECFILE)', prefix: 'SECFILE' },
  { id: 'DRMHDR_MAGIC', label: '通用 DRM 加密头 (DRMHDR)', prefix: 'DRMHDR' },
  { id: 'ENC_HDR_MAGIC', label: '通用加密封装头 (ENC_HDR)', prefix: 'ENC_HDR' },
];

const BINARY_MAGIC_RULES: readonly HeaderRule[] = [
  {
    // Custom 4-byte binary magic 0x45 0x4E 0x43 0x00 ("ENC\0") or 0x44 0x52 0x4D 0x01 ("DRM\x01")
    id: 'BIN_ENC_MAGIC',
    label: '二进制终端加密封装头',
    match: (head) =>
      (head.length >= 4 && head[0] === 0x45 && head[1] === 0x4e && head[2] === 0x43 && head[3] === 0x00) ||
      (head.length >= 4 && head[0] === 0x44 && head[1] === 0x52 && head[2] === 0x4d && head[3] === 0x01),
  },
  {
    // Microsoft/OLE encrypted DRM wrapper marker inside first 64 bytes
    id: 'DRM_WRAPPER_MARKER',
    label: '终端加密包装头标记',
    match: (head) => {
      const ascii = head.subarray(0, 64).toString('latin1');
      return ascii.includes('__DRM_LOCKED__') || ascii.includes('ENCRYPTED_ENDPOINT');
    },
  },
];

/**
 * Mandatory first-64-byte header sniffer to block newly uploaded endpoint-encrypted
 * files from polluting the controlled Git+LFS electronic vault.
 */
export function sniffEncryptedHeader(buffer: Buffer): EncryptedHeaderSniffResult {
  const head = buffer.subarray(0, 64);
  if (head.length === 0) {
    return { isEncrypted: false, signature: null, reason: null };
  }

  const headLatin1 = head.toString('latin1');
  const headUpper = headLatin1.toUpperCase();

  for (const sig of ASCII_PREFIX_SIGNATURES) {
    if (headUpper.startsWith(sig.prefix.toUpperCase()) || headLatin1.startsWith(sig.prefix)) {
      return {
        isEncrypted: true,
        signature: sig.id,
        reason: `检测到受控仓禁入的终端加密文件头（${sig.label}），请先在解密白名单通道脱密后再提交`,
      };
    }
  }

  for (const rule of BINARY_MAGIC_RULES) {
    if (rule.match(head)) {
      return {
        isEncrypted: true,
        signature: rule.id,
        reason: `检测到受控仓禁入的终端加密文件头（${rule.label}），请先脱密后再提交`,
      };
    }
  }

  return { isEncrypted: false, signature: null, reason: null };
}
