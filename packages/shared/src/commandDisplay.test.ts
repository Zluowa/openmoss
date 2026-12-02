import { describe, expect, it } from "vitest";

import { failedReadRowParts, failedReadRowText, isNotFoundToolFailureText } from "./commandDisplay";

describe("isNotFoundToolFailureText", () => {
  it("matches not-found errors across POSIX, Windows, PowerShell, Node, and Chinese outputs", () => {
    expect(isNotFoundToolFailureText("cat: missing.txt: No such file or directory")).toBe(true);
    expect(isNotFoundToolFailureText("ENOENT: no such file or directory, open '/a/b'")).toBe(true);
    expect(
      isNotFoundToolFailureText(
        "Get-Content : Cannot find path 'D:\\missing.txt' because it does not exist.",
      ),
    ).toBe(true);
    expect(
      isNotFoundToolFailureText("PathNotFound,Microsoft.PowerShell.Commands.GetContentCommand"),
    ).toBe(true);
    expect(isNotFoundToolFailureText("ItemNotFoundException: ObjectNotFound")).toBe(true);
    expect(isNotFoundToolFailureText("文件不存在")).toBe(true);
    expect(isNotFoundToolFailureText("系统找不到指定的文件")).toBe(true);
    expect(isNotFoundToolFailureText(undefined, "Error: File not found")).toBe(true);
  });

  it("returns false for non-not-found errors and empty inputs", () => {
    expect(isNotFoundToolFailureText()).toBe(false);
    expect(isNotFoundToolFailureText(undefined, "")).toBe(false);
    expect(isNotFoundToolFailureText("EACCES: permission denied")).toBe(false);
    expect(isNotFoundToolFailureText("Exit code 1")).toBe(false);
  });
});

describe("failedReadRowText and failedReadRowParts", () => {
  it("formats zh-CN failed reads matching desktop copy", () => {
    expect(failedReadRowText("/repo/missing.txt", true, "zh-CN")).toBe("没找到 missing.txt");
    expect(failedReadRowText("C:\\work\\secret.key", false, "zh-CN")).toBe("读不到 secret.key");
    expect(failedReadRowText("a/one.txt, b/two.txt", true, "zh-CN")).toBe(
      "没找到 one.txt, two.txt",
    );
    expect(failedReadRowText("", true, "zh-CN")).toBe("没找到文件");
    expect(failedReadRowText("", false, "zh-CN")).toBe("读不到文件");
    expect(failedReadRowParts("/repo/missing.txt", true, "zh-CN")).toEqual({
      heading: "没找到",
      object: "missing.txt",
    });
  });

  it("formats en failed reads matching desktop copy", () => {
    expect(failedReadRowText("/repo/missing.txt", true, "en")).toBe("Couldn't find missing.txt");
    expect(failedReadRowText("secret.key", false, "en")).toBe("Couldn't read secret.key");
    expect(failedReadRowText("", true, "en")).toBe("Couldn't find file");
    expect(failedReadRowText("", false, "en")).toBe("Couldn't read file");
    expect(failedReadRowParts("/repo/secret.key", false, "en")).toEqual({
      heading: "Couldn't read",
      object: "secret.key",
    });
  });
});
