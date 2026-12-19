/** Only the OTP and TTL are variable; nothing from the request is injected as HTML. */
export function renderCustomerResetOtpEmail(
  otp: string,
  ttlMinutes = 15,
): { subject: string; html: string; text: string } {
  if (!/^[0-9]{6}$/.test(otp) || ttlMinutes !== 15)
    throw new Error('Invalid OTP template arguments');
  const subject = 'Código para restablecer tu contraseña · Cocoa Salon';
  const text = `Cocoa Salon · Recuperación de contraseña\n\nTu código de confirmación es: ${otp}\n\nEl código vence en ${ttlMinutes} minutos. No compartas este código. Nuestro equipo de soporte nunca te lo pedirá.\n\nSi no solicitaste este código, puedes ignorar el mensaje.\n\n© Cocoa Salon`;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f7f2ee;font-family:Arial,sans-serif;color:#2f2219"><table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="padding:28px 12px"><tr><td align="center"><table role="presentation" cellspacing="0" cellpadding="0" width="100%" style="max-width:520px;background:#fff;border-radius:14px;border:1px solid #eadfd6"><tr><td style="padding:32px"><p style="color:#6f4528;font-size:15px;font-weight:bold;letter-spacing:1.2px;margin:0 0 12px">COCOA SALON</p><h1 style="font-size:24px;line-height:1.3;margin:0 0 12px;color:#2f2219">Recupera tu contraseña</h1><p style="font-size:16px;margin:0 0 16px">Usa el siguiente código para confirmar tu solicitud:</p><p style="font-family:monospace;letter-spacing:7px;font-size:34px;font-weight:bold;text-align:center;padding:22px;background:#fdf8f4;border:1px solid #e6d5c7;color:#5c3a21;border-radius:10px;margin:0 0 18px">${otp}</p><p style="font-size:15px;margin:0 0 12px">Vence en <strong>${ttlMinutes} minutos</strong>. No lo compartas: el equipo de Cocoa Salon nunca lo solicitará.</p><p style="font-size:14px;color:#6e5b4e;margin:0 0 16px">Si no solicitaste este código, ignora el mensaje.</p><p style="font-size:12px;color:#8c7a6e;border-top:1px solid #efe6df;padding-top:14px;margin:0">Cocoa Salon · Correo automático de seguridad</p></td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text };
}
