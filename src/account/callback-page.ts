/**
 * The pages the sign-in's loopback server shows in the browser. They look like Abstract's consent
 * page: logo, one centered card, the same colors and type. Self-contained: the server runs on
 * 127.0.0.1 with no network, so the page loads no font, image, script or stylesheet.
 */

export type CallbackPage = { status: number; title: string; message: string; tone: "success" | "error" };

export const PAGES = {
  signedIn: {
    status: 200,
    title: "You are signed in",
    message: "You can close this tab and go back to the terminal.",
    tone: "success",
  },
  denied: {
    status: 400,
    title: "Sign-in canceled",
    message: "You did not allow the Abstract CLI. Nothing was saved. You can close this tab.",
    tone: "error",
  },
  wrongState: {
    status: 400,
    title: "This link is not for this sign-in",
    message: "It does not match the sign-in waiting in your terminal. Go back to the terminal and open the link it shows.",
    tone: "error",
  },
  notFound: {
    status: 404,
    title: "Page not found",
    message: "This page only finishes a sign-in. Go back to the terminal.",
    tone: "error",
  },
} as const satisfies Record<string, CallbackPage>;

/** A sign-in that did not finish: the terminal shows the same message. */
export function failedPage(status: number, message: string): CallbackPage {
  return { status, title: "The sign-in did not finish", message, tone: "error" };
}

/** Stops the browser asking the server for /favicon.ico: the Abstract mark, inline. */
const FAVICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 91 91"><path fill="#20E492" fill-rule="evenodd" d="${markPath()}"/></svg>`,
  );

/** The response headers: no cache (the URL holds the code), and nothing but inline styles and images. */
export const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  Connection: "close",
};

export function renderPage(page: CallbackPage): string {
  const icon = page.tone === "success" ? CHECK : CROSS;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${escape(page.title)} · Abstract CLI</title>
<link rel="icon" href="${FAVICON}">
<style>${STYLES}</style>
</head>
<body>
<main>
<header>${LOGO}</header>
<div class="center">
<section class="card" data-tone="${page.tone}">
<span class="badge" aria-hidden="true">${icon}</span>
<h1>${escape(page.title)}</h1>
<p>${inlineCode(escape(page.message))}</p>
</section>
</div>
</main>
</body>
</html>
`;
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** `abstractapi login` in a message, as the terminal writes it, becomes code. */
function inlineCode(html: string): string {
  return html.replace(/`([^`]+)`/g, "<code>$1</code>");
}

// The consent page's tokens: white plane, #18181b text, #6e6e77 muted, #d4d4d0 ring, 12px card
// radius, 28px semibold title, Inter when the machine has it.
const STYLES = `
:root{color-scheme:light;--background:#fff;--card:#fff;--foreground:#18181b;--muted:#f3f3f1;--muted-foreground:#6e6e77;--border:#d4d4d0;--primary:#1fe492;--success:#eef7f1;--success-foreground:#337654;--danger:#fcf0ef;--danger-foreground:#96413f}
*{box-sizing:border-box}
body{margin:0;background:var(--background);color:var(--foreground);font-family:"Inter Variable",Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-size:14px;line-height:20px;-webkit-font-smoothing:antialiased}
main{display:flex;flex-direction:column;gap:24px;min-height:100vh;min-height:100dvh;padding:24px}
header{margin:0 auto;color:var(--foreground)}
header svg{display:block;height:20px;width:auto}
.center{display:flex;flex:1;flex-direction:column;align-items:center;justify-content:flex-start;gap:24px;padding:48px 0 32px}
.card{width:100%;max-width:448px;display:flex;flex-direction:column;align-items:center;gap:12px;padding:32px 24px;border-radius:12px;background:var(--card);box-shadow:0 0 0 1px var(--border);text-align:center}
.badge{display:flex;align-items:center;justify-content:center;width:40px;height:40px;margin-bottom:4px;border-radius:9999px}
.badge svg{width:20px;height:20px}
.card[data-tone=success] .badge{background:var(--success);color:var(--success-foreground)}
.card[data-tone=error] .badge{background:var(--danger);color:var(--danger-foreground)}
h1{margin:0;font-size:28px;line-height:35px;font-weight:600;letter-spacing:-0.025em;text-wrap:balance}
p{margin:0;color:var(--muted-foreground)}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;padding:1px 6px;border-radius:6px;background:var(--muted);color:var(--foreground);white-space:nowrap}
@media (min-width:640px){.center{padding-top:64px}}
@media (min-width:768px){main{padding:40px}header{margin:0}}
@media (min-width:1024px){.center{justify-content:center;padding:32px 0}}
`
  .trim()
  .replace(/\n/g, "");

const CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`;

function markPath(): string {
  return "M83.4323 0H6.66114C3.00277 0 0 3.00314 0 6.66151V83.4326C0 87.1456 3.00277 90.1487 6.66114 90.1487H19.9295C23.0965 89.9849 25.1714 88.7837 26.2088 86.4358C28.7752 78.4092 36.3103 72.6213 45.2105 72.6213C54.1107 72.6213 61.6459 78.4092 64.2668 86.4358C65.3042 88.7837 67.3791 89.9849 70.5461 90.1487H83.4323C87.1452 90.1487 90.1484 87.1456 90.1484 83.4326V6.66151C90.1484 3.00314 87.1452 0 83.4323 0ZM63.3385 53.8381H26.7549C25.772 53.8381 25.1168 52.746 25.6082 51.8178L43.9 20.1483C44.4461 19.2747 45.7019 19.2747 46.248 20.1483L64.5398 51.8178C65.0312 52.746 64.376 53.8381 63.3385 53.8381Z";
}

/** The Abstract logo: the green mark and the wordmark, as the dashboard draws it. */
const LOGO = `<svg viewBox="0 0 607 92" role="img" aria-label="Abstract"><path fill="#20E492" fill-rule="evenodd" d="${markPath()}"/><g fill="currentColor"><path d="M481.666 31.2826V36.7444C481.666 38.8198 481.939 40.9499 482.376 42.9707L483.032 45.8108C483.141 46.2478 482.813 46.6301 482.376 46.6301H481.011C481.011 46.6301 480.465 46.4662 480.355 46.1385C477.734 37.1813 469.76 30.0811 456.761 30.0811C439.447 30.0811 428.25 43.1892 428.25 60.6121C428.25 78.035 439.447 91.1978 456.761 91.1978C469.76 91.1978 477.734 84.1522 480.355 75.2496C480.465 74.9765 480.683 74.758 481.011 74.758H482.376C482.813 74.758 483.141 75.1949 483.032 75.5773L482.376 78.472C481.939 80.4928 481.666 82.5683 481.666 84.6437V90.0508H491.388V31.2826H481.666ZM459.328 82.9506C447.148 82.9506 437.918 76.4511 437.918 60.6121C437.918 44.7731 447.148 38.4921 459.328 38.4921C471.507 38.4921 481.666 44.9916 481.666 60.6121C481.666 76.2327 471.398 82.9506 459.328 82.9506Z"/><path d="M158.333 6.65088H138.234L111.417 89.9969H121.084L129.986 62.0874H166.58L175.483 89.9969H185.204L158.333 6.65088ZM134.192 49.0885L134.465 48.2693L146.699 9.81868C146.699 9.81868 147.082 9.38174 147.355 9.38174H149.212C149.212 9.38174 149.758 9.5456 149.867 9.81868L161.227 45.4292L162.374 49.0885L163.849 53.8402L164.013 54.3318H132.444L132.608 53.8402L134.192 49.0885Z"/><path d="M232.282 30.0269C219.065 30.0269 211.2 37.1272 208.524 46.139C208.524 46.4121 208.196 46.6306 207.923 46.6306H206.503C206.066 46.6306 205.793 46.1936 205.902 45.8113L206.612 42.5343C207.049 40.7865 207.213 38.9295 207.213 37.1272V3.10059H197.546V89.9967H207.213V85.1904C207.213 82.7326 206.94 80.2748 206.394 77.8717L205.902 75.5777C205.793 75.1408 206.066 74.7585 206.503 74.7585H207.923C207.923 74.7585 208.469 74.9223 208.524 75.25C211.2 84.098 219.065 91.1983 232.282 91.1983C249.323 91.1983 260.192 78.0355 260.192 60.558C260.192 43.0805 249.323 30.0269 232.282 30.0269ZM229.333 82.8965C217.262 82.8965 207.213 76.1785 207.213 60.558C207.213 44.9374 217.262 38.438 229.333 38.438C241.403 38.438 250.524 45.0467 250.524 60.558C250.524 76.0693 241.512 82.8965 229.333 82.8965Z"/><path d="M320.22 74.7589C320.22 83.6069 314.649 91.1987 297.062 91.1987C278 91.1987 270.19 82.2961 270.19 68.3687H279.912C279.912 78.5275 285.811 83.2792 297.171 83.2792C306.292 83.2792 310.552 81.1491 310.552 75.0866C310.552 67.4402 302.578 66.1294 293.02 63.18C281.933 59.6299 272.921 56.189 272.921 45.5387C272.921 36.1991 280.841 30.0273 294.331 30.0273C312.628 30.0273 318.199 40.0769 318.199 49.7988H308.532C308.532 41.8793 303.671 37.9469 294.331 37.9469C287.832 37.9469 282.643 39.9677 282.643 45.3202C282.643 50.6727 286.739 52.6389 296.243 55.6975C307.822 59.5207 320.22 62.0877 320.22 74.7589Z"/><path d="M370.137 82.8962V91.198H347.799C342.228 91.5257 339.606 88.5764 339.606 83.1693V39.6393H326.716V31.2282H339.606V13.1499H349.437V31.2282H367.734V39.6393H349.437V82.8962H370.137Z"/><path d="M424.267 30.1905V38.547H393.135V89.9965H383.468V38.2193C383.468 32.6483 386.035 29.9174 391.606 30.1905H424.267Z"/><path d="M548.352 67.7679H558.183C556.654 84.8085 542.125 91.1987 530.765 91.1987C511.704 91.1987 500.726 77.599 500.726 60.5584C500.726 43.5178 511.704 30.0273 530.765 30.0273C542.125 30.0273 556.654 36.5268 558.183 53.5674H548.352C546.713 42.3709 539.285 38.4384 530.765 38.4384C516.783 38.4384 510.393 48.488 510.393 60.5584C510.393 72.6288 516.783 82.8969 530.765 82.8969C539.285 82.8969 546.713 78.9098 548.352 67.7679Z"/><path d="M606.954 82.8962V91.198H584.615C579.044 91.5257 576.477 88.5764 576.477 83.1693V39.6393H563.588V31.2282H576.477V13.1499H586.254V31.2282H604.605V39.6393H586.254V82.8962H606.954Z"/></g></svg>`;
