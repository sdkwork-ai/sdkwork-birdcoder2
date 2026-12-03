/** CSS Modules declarations for this package's stylesheets. */
declare module '*.module.css' {
  /** Class name map emitted by the bundler. */
  const classes: Readonly<Record<string, string>>
  export default classes
}
