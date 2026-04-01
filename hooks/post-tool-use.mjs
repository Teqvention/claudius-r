// .claude/hooks/post-tool-use.mjs

import { execSync } from "node:child_process";

const input = JSON.parse(
  await new Promise((resolve) => {
    let data = "";
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
  }),
);

const { tool_name, tool_input } = input;
const filePath = tool_input?.path;

if (!filePath) process.exit(0);
if (!["create_file", "str_replace"].includes(tool_name)) process.exit(0);
if (!/\.(ts|tsx|js|jsx)$/.test(filePath)) process.exit(0);

try {
  execSync(`pnpm prettier --write "${filePath}"`, { stdio: "inherit" });
} catch {
  process.exit(0); // don't block the agent if prettier fails
}

if (filePath?.includes("schema") && /\.(ts)$/.test(filePath)) {
  try {
    execSync("pnpm db:generate", { stdio: "inherit" });
  } catch {
    process.exit(0);
  }
}
