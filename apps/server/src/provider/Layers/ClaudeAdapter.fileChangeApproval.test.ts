import { describe, expect, it } from "vitest";

import { fileChangeApprovalDetail } from "./ClaudeAdapter.ts";

describe("Claude file-change approval card text", () => {
  it("shows the text a Write puts in the file, not the tool's JSON", () => {
    expect(
      fileChangeApprovalDetail({ file_path: "D:\\w\\a.txt", content: "春天来了。\n第二行" }),
    ).toBe("春天来了。\n第二行");
  });

  it("shows an Edit as the lines it replaces and the lines that replace them", () => {
    expect(
      fileChangeApprovalDetail({
        file_path: "a.ts",
        old_string: "const a = 1;",
        new_string: "const a = 2;\nconst b = 3;",
      }),
    ).toBe("- const a = 1;\n+ const a = 2;\n+ const b = 3;");
    expect(fileChangeApprovalDetail({ file_path: "a.ts", old_string: "", new_string: "x" })).toBe(
      "+ x",
    );
  });

  it("shows every edit of a MultiEdit, and gives up on shapes it does not know", () => {
    expect(
      fileChangeApprovalDetail({
        file_path: "a.ts",
        edits: [
          { old_string: "a", new_string: "b" },
          { old_string: "c", new_string: "d" },
        ],
      }),
    ).toBe("- a\n+ b\n\n- c\n+ d");
    expect(fileChangeApprovalDetail({ file_path: "a.ts", edits: [{ text: "?" }] })).toBeUndefined();
    expect(fileChangeApprovalDetail({ file_path: "a.ts" })).toBeUndefined();
  });
});
