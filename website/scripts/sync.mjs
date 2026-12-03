// CHANGELOG.md, ROADMAP.md, CONTRIBUTING.md and SECURITY.md belong to the repo.
// The site reads them from there and adds a front matter block, so a release
// note is never written twice and never drifts.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const docs = join(here, "..", "src", "content", "docs");

const pages = [
  {
    from: "CHANGELOG.md",
    to: "releases/changelog.md",
    title: "Changelog",
    description: "What changed in each release of Ushabti.",
    lede: "Every release, newest first. Versions follow semantic versioning: `:edge` is `main` rebuilt each night, and a number is a release.",
  },
  {
    from: "ROADMAP.md",
    to: "releases/roadmap.md",
    title: "Roadmap",
    description: "What is done, what comes next, and what Ushabti will never do.",
    lede: "Where Ushabti is and where it goes next — including the list of things it will not do, which is the more useful half.",
  },
  {
    from: "CONTRIBUTING.md",
    to: "internals/contributing.md",
    title: "Contributing",
    description: "How to set up, test and send a change to Ushabti.",
    lede: "Ushabti is small on purpose, and it stays small. This is how to work on it.",
  },
  {
    from: "SECURITY.md",
    to: "internals/security.md",
    title: "Security",
    description: "How to report a weakness in Ushabti, and what is already known.",
    lede: "Read this before you put Ushabti anywhere a stranger can reach it.",
  },
];

// Links in the repo point at repo files. On the site they must point at pages:
// a page of the site where one exists, otherwise the file on GitHub. A link
// may carry an anchor, which goes along with it.
const github = "https://github.com/jaklimoff/ushabti/blob/main/";
const onSite = {
  "CHANGELOG.md": "/releases/changelog/",
  "ROADMAP.md": "/releases/roadmap/",
  "CONTRIBUTING.md": "/internals/contributing/",
  "SECURITY.md": "/internals/security/",
  "README.md": "/",
  "docs/agents.md": "/agents/",
  "docs/import.md": "/guides/import/",
  "docs/webhooks.md": "/api/webhooks/",
};
// A section of a repo file that has a page of its own on the site.
const sections = {
  "README.md#files-on-a-task": "/start/configuration/#files-on-a-task-s3_-and-attachment_",
};

function rewriteLink(target) {
  if (/^[a-z]+:|^\/|^#/i.test(target)) return target;
  const path = target.replace(/^\.\//, "");
  if (sections[path]) return sections[path];
  const [file, anchor] = path.split("#", 2);
  const hash = anchor === undefined ? "" : `#${anchor}`;
  // The home page is not the README, so a section of it lives on GitHub.
  if (file === "README.md" && hash) return github + file + hash;
  if (onSite[file]) return onSite[file] + hash;
  return github + file + hash;
}

const rewriteLinks = (body) =>
  body.replace(/\]\(([^()\s]+)\)/g, (_, target) => `](${rewriteLink(target)})`);

for (const page of pages) {
  const raw = await readFile(join(repo, page.from), "utf8");
  // The repo file opens with its own H1. The page title replaces it.
  let body = raw.replace(/^#\s+.*\n+/, "");
  body = rewriteLinks(body);

  const front = [
    "---",
    `title: ${page.title}`,
    `description: ${JSON.stringify(page.description)}`,
    "editUrl: false",
    "---",
    "",
    `:::note[From the repository]`,
    `${page.lede} This page is built from [\`${page.from}\`](https://github.com/jaklimoff/ushabti/blob/main/${page.from}) at every deploy.`,
    ":::",
    "",
  ].join("\n");

  // A fresh checkout has no releases/ directory: every file in it is generated
  // and therefore ignored, and git does not track an empty directory.
  const target = join(docs, page.to);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, front + body);
  console.log(`[sync] ${page.from} → src/content/docs/${page.to}`);
}
