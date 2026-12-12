// Group plays by the same calendar on every device. Only a validated public
// time zone goes into the page, regardless of other deployment settings.
export const timeZone = process.env.LISTENING_TIMEZONE?.trim() || "UTC";
try {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(timeZone)) throw new RangeError();
  new Intl.DateTimeFormat("en", { timeZone });
} catch {
  throw new Error("Set LISTENING_TIMEZONE to a valid IANA time zone or UTC.");
}

export function configureHtml(html) {
  return html.replace(
    'data-listening-timezone="UTC"',
    `data-listening-timezone="${timeZone}"`,
  );
}
