/* The version of package.json, put here by `env` in next.config.mjs at build,
   so a browser gets the one string and not the file. */
export const VERSION: string = process.env.USHABTI_VERSION ?? "";
