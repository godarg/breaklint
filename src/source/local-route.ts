/** Every escape, or sequence of escapes, that is well-formed UTF-8; a broken one is left out. */
const ESCAPES = /%[0-7][0-9a-f]|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-7](?:%[89ab][0-9a-f]){3}/giu;

/**
 * The one spelling of a loopback route: percent-decoded once. Discovery, the server, the request roles
 * and the font identity all use it as their key; the browser asks for `mein%20stil.css` whether the
 * document says that or `mein stil.css`. A malformed escape is part of the name, as it is for the
 * browser, and says nothing about the others: `50% neu.css` is asked for as `50%%20neu.css`. Slashes
 * in a row are one: `/img//a.svg` is the file `/img/a.svg`, and two requests for one file share their roles.
 */
export function localRoute(pathname: string): string {
  return pathname.replace(ESCAPES, (escape) => {
    try { return decodeURIComponent(escape); } catch { return escape; }
  }).replace(/\/{2,}/gu, "/");
}
