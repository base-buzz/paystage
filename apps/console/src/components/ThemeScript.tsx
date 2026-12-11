/**
 * Apply the stored theme before first paint.
 *
 * Without this the page renders in the system theme and then snaps to the chosen one — a flash that looks like a bug.
 * Server-rendered markup cannot read localStorage, so this runs inline in <head>.
 */
export function ThemeScript() {
  /**
   * Also marks the admin host before first paint. The dashboard shell hides the public header with a CSS rule keyed on this attribute, and
   * an attribute set after hydration would paint the site nav first and remove it — the flash ThemeScript exists to prevent.
   */
  const code = `try{var t=localStorage.getItem("paystage.theme");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t)}if(location.hostname==="admin.paystage.xyz"){document.documentElement.setAttribute("data-admin","1")}}catch(e){}`;
  return <script dangerouslySetInnerHTML={{ __html: code }} />;
}
