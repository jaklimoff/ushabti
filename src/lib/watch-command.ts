/* The two tool lists of the watch command that Connect prints. README.md,
   SKILL.md and connect.mdx print the same two, and a test holds them equal.
   Neither is a safe mode: Bash(node:*) runs any Node code. */
export const BOARD_TOOLS = "Bash(node:*)";
export const EDIT_TOOLS = "Bash(node:*) Edit Write Bash(git:*)";

/** The cd stops the paste with an error while the folder is not filled in. */
export const watchCommand = (tools: string) => `cd ~/your-repo && \\
node ~/.claude/skills/ushabti/board.mjs watch --on assigned,mention \\
  --run 'claude -p {prompt} --allowedTools "${tools}"'`;
