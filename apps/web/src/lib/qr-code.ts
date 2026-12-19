import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

/**
 * An address as a code a phone scans, as a data URL; null while it renders, when there is no
 * address, or when it cannot be encoded.
 */
export function useQrCode(text: string | null, width = 176): string | null {
  const [qr, setQr] = useState<string | null>(null)
  useEffect(() => {
    if (!text) {
      setQr(null)
      return
    }
    let live = true
    QRCode.toDataURL(text, { margin: 1, width })
      .then((data) => {
        if (live) setQr(data)
      })
      .catch(() => {
        if (live) setQr(null)
      })
    return () => {
      live = false
    }
  }, [text, width])
  return qr
}
