import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const modulePath = path.resolve(__dirname, "../../../website/release-url.js");
const { validateGitHubUrl } = require(modulePath);

describe("validateGitHubUrl", () => {
  describe("valid URLs", () => {
    it("accepts GitHub release pages for AashishH15/Lexicon", () => {
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases", "page"),
        "https://github.com/AashishH15/Lexicon/releases",
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/latest", "page"),
        "https://github.com/AashishH15/Lexicon/releases/latest",
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3", "page"),
        "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3",
      );
      assert.equal(
        validateGitHubUrl("https://github.com/aashishh15/lexicon/releases/tag/v0.11.0-beta.1", "page"),
        "https://github.com/aashishh15/lexicon/releases/tag/v0.11.0-beta.1",
      );
    });

    it("accepts GitHub release asset download URLs for AashishH15/Lexicon", () => {
      const urls = [
        "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_aarch64.dmg",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/Lexicon_0.10.3_amd64.deb",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.1/lexicon-chrome-0.11.0-beta.1.zip",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.11.0-beta.1/lexicon-firefox-0.11.0-beta.1.xpi",
        "https://github.com/aashishh15/lexicon/releases/download/v0.10.3/Lexicon_0.10.3_x64-setup.exe",
      ];
      for (const url of urls) {
        assert.equal(validateGitHubUrl(url, "asset"), url);
      }
    });
  });

  describe("rejected schemes", () => {
    const badSchemes = [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "http://github.com/AashishH15/Lexicon/releases/latest",
      "http://github.com/AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "file:///C:/Windows/System32/cmd.exe",
      "ftp://github.com/AashishH15/Lexicon/releases/latest",
    ];

    for (const url of badSchemes) {
      it(`rejects ${url}`, () => {
        assert.equal(validateGitHubUrl(url, "page"), null);
        assert.equal(validateGitHubUrl(url, "asset"), null);
      });
    }
  });

  describe("rejected hosts and authority tricks", () => {
    const badHosts = [
      "https://github.com.evil.example/AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "https://evil-github.com/AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "https://github.com./AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "https://github.com:8443/AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "https://github.com@evil.example/AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "https://user:pass@github.com/AashishH15/Lexicon/releases/download/v0.10.3/a.exe",
      "https://objects.githubusercontent.com/github-production-release-asset/1/a.exe",
      "https://release-assets.githubusercontent.com/github-production-release-asset/1/a.exe",
      "https://raw.githubusercontent.com/AashishH15/Lexicon/master/README.md",
    ];

    for (const url of badHosts) {
      it(`rejects ${url}`, () => {
        assert.equal(validateGitHubUrl(url, "page"), null);
        assert.equal(validateGitHubUrl(url, "asset"), null);
      });
    }
  });

  describe("rejected paths and traversal", () => {
    it("rejects wrong owner, fork repo, and non-releases paths", () => {
      const badPaths = [
        "https://github.com/other/Lexicon/releases/tag/v0.10.3",
        "https://github.com/AashishH15/OtherRepo/releases/download/v0.10.3/a.exe",
        "https://github.com/AashishH15/Lexicon-fork/releases/download/v0.10.3/a.exe",
        "https://github.com/AashishH15/Lexicon-fork/releases/latest",
        "https://github.com/AashishH15/Lexicon/releases-evil/latest",
        "https://github.com/AashishH15/Lexicon/archive/refs/heads/master.zip",
        "https://github.com/AashishH15/Lexicon/issues/1",
        "https://github.com/AashishH15/Lexicon/releases/download/../../other/repo/releases/download/v1/a.exe",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/a%2fb.exe",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/a%5cb.exe",
        "https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3%2f..%2f..%2fother",
        "https://github.com/AashishH15/Lexicon/releases/download/v0.10.3\\a.exe",
      ];

      for (const url of badPaths) {
        assert.equal(validateGitHubUrl(url, "page"), null, `page should reject ${url}`);
        assert.equal(validateGitHubUrl(url, "asset"), null, `asset should reject ${url}`);
      }
    });

    it("requires /releases/download/<tag>/<file> for asset URLs", () => {
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/tag/v0.10.3", "asset"),
        null,
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/latest", "asset"),
        null,
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/download/v0.10.3", "asset"),
        null,
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/", "asset"),
        null,
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/download/v0.10.3/sub/file.exe", "asset"),
        null,
      );
    });
  });

  describe("rejected non-string, malformed, and unknown-kind inputs", () => {
    it("rejects non-strings, whitespace padding, control chars, and invalid kind", () => {
      const badInputs = [
        null,
        undefined,
        123,
        {},
        "",
        "   ",
        " https://github.com/AashishH15/Lexicon/releases/latest",
        "https://github.com/AashishH15/Lexicon/releases/latest ",
        "https://github.com/AashishH15/Lexicon/releases/latest\n",
        "https://github.com/AashishH15/Lexicon/releases/latest\r\n",
        "not-a-url",
      ];
      for (const value of badInputs) {
        assert.equal(validateGitHubUrl(value, "page"), null);
        assert.equal(validateGitHubUrl(value, "asset"), null);
      }

      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/latest", "other"),
        null,
      );
      assert.equal(
        validateGitHubUrl("https://github.com/AashishH15/Lexicon/releases/latest"),
        null,
      );
    });
  });
});
