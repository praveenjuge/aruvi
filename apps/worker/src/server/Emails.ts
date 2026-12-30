/** `join` makes an account, `reset` gives one a new password. */
export type LinkKind = "join" | "reset"

interface Words {
  readonly subject: string
  readonly intro: string
  readonly button: string
}
interface Language {
  readonly join: Words
  readonly reset: Words
  /** How long the link works. */
  readonly lasts: string
  /** For someone who didn't ask. */
  readonly ignore: string
}

const languages: Record<string, Language> = {
  en: {
    join: { subject: "Create your Aruvi account", intro: "Choose a password, and your library is ready.", button: "Choose your password" },
    reset: { subject: "Choose a new Aruvi password", intro: "Here's your link to choose a new password.", button: "Choose a new password" },
    lasts: "The link works once, for an hour.",
    ignore: "Didn't ask for this? Then you can ignore it. Nothing changes."
  },
  es: {
    join: { subject: "Crea tu cuenta de Aruvi", intro: "Elige una contraseña y tu biblioteca estará lista.", button: "Elegir contraseña" },
    reset: { subject: "Elige una nueva contraseña de Aruvi", intro: "Aquí tienes tu enlace para elegir una nueva contraseña.", button: "Elegir nueva contraseña" },
    lasts: "El enlace funciona una vez, durante una hora.",
    ignore: "¿No lo pediste? Puedes ignorarlo. Nada cambia."
  },
  de: {
    join: { subject: "Erstelle dein Aruvi-Konto", intro: "Wähle ein Passwort, dann ist deine Bibliothek bereit.", button: "Passwort wählen" },
    reset: { subject: "Wähle ein neues Aruvi-Passwort", intro: "Hier ist dein Link für ein neues Passwort.", button: "Neues Passwort wählen" },
    lasts: "Der Link funktioniert einmal, eine Stunde lang.",
    ignore: "Nicht angefordert? Dann kannst du das ignorieren. Es ändert sich nichts."
  },
  fr: {
    join: { subject: "Créez votre compte Aruvi", intro: "Choisissez un mot de passe et votre bibliothèque est prête.", button: "Choisir un mot de passe" },
    reset: { subject: "Choisissez un nouveau mot de passe Aruvi", intro: "Voici votre lien pour choisir un nouveau mot de passe.", button: "Choisir un nouveau mot de passe" },
    lasts: "Le lien fonctionne une seule fois, pendant une heure.",
    ignore: "Vous n'avez rien demandé ? Ignorez ce message. Rien ne change."
  },
  pt: {
    join: { subject: "Crie sua conta do Aruvi", intro: "Escolha uma senha e sua biblioteca estará pronta.", button: "Escolher senha" },
    reset: { subject: "Escolha uma nova senha do Aruvi", intro: "Aqui está seu link para escolher uma nova senha.", button: "Escolher nova senha" },
    lasts: "O link funciona uma vez, por uma hora.",
    ignore: "Não pediu isso? Pode ignorar. Nada muda."
  },
  ja: {
    join: { subject: "Aruvi のアカウントを作成", intro: "パスワードを決めると、ライブラリを使えるようになります。", button: "パスワードを決める" },
    reset: { subject: "Aruvi の新しいパスワード", intro: "新しいパスワードを決めるためのリンクです。", button: "新しいパスワードを決める" },
    lasts: "リンクは1時間以内に1回だけ使えます。",
    ignore: "心当たりがない場合は、無視してください。何も変わりません。"
  },
  ta: {
    join: { subject: "உங்கள் Aruvi கணக்கை உருவாக்குங்கள்", intro: "ஒரு கடவுச்சொல்லைத் தேர்ந்தெடுங்கள், உங்கள் நூலகம் தயாராகிவிடும்.", button: "கடவுச்சொல்லைத் தேர்ந்தெடு" },
    reset: { subject: "புதிய Aruvi கடவுச்சொல்லைத் தேர்ந்தெடுங்கள்", intro: "புதிய கடவுச்சொல்லைத் தேர்ந்தெடுப்பதற்கான இணைப்பு இதோ.", button: "புதிய கடவுச்சொல்லைத் தேர்ந்தெடு" },
    lasts: "இணைப்பு ஒரு முறை மட்டும், ஒரு மணி நேரம் வரை செயல்படும்.",
    ignore: "நீங்கள் இதைக் கேட்கவில்லையா? புறக்கணிக்கலாம். எதுவும் மாறாது."
  }
}

/** The first language someone's browser asks for that Aruvi speaks, else English. */
const languageOf = (acceptLanguage: string) =>
  acceptLanguage.split(",").map((tag) => tag.trim().slice(0, 2).toLowerCase()).find((code) => Object.hasOwn(languages, code)) ?? "en"

/** The email with a link. Nothing in it comes from whoever asked, who may be a stranger. */
export const linkEmail = (kind: LinkKind, url: string, acceptLanguage: string) => {
  const code = languageOf(acceptLanguage)
  const { [kind]: { subject, intro, button }, lasts, ignore } = languages[code]!
  const { host } = new URL(url)
  return {
    subject,
    text: `${intro}\n\n${url}\n\n${lasts}\n\n${ignore}\n\nAruvi · ${host}\n`,
    html: `<!doctype html>
<html lang="${code}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${subject}</title></head>
<body style="margin:0;padding:32px 20px;font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:440px;margin:0 auto">
<p style="margin:0 0 24px;font-weight:600">Aruvi</p>
<h1 style="margin:0 0 8px;font-size:20px;line-height:1.3;font-weight:600">${subject}</h1>
<p style="margin:0 0 24px">${intro}</p>
<p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;padding:10px 18px;border-radius:6px;background:#2b7a3b;color:#ffffff;font-weight:600;text-decoration:none">${button}</a></p>
<p style="margin:0 0 24px;font-size:14px">${lasts}</p>
<p style="margin:0;font-size:13px;opacity:.7">${ignore}<br>${host}</p>
</div></body></html>`
  }
}
