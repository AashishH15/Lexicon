// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OnboardingModal from "../OnboardingModal.jsx";
import * as api from "../api.js";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../api.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getGpuPackages: vi.fn(),
    installGpuPackage: vi.fn(),
    getAiStatus: vi.fn().mockResolvedValue({
      models_ready: { "2b": false },
      preference: { backend: "auto", model_key: "2b" },
      active_backend: "bundled",
    }),
  };
});

describe("OnboardingModal keyboard access", () => {
  let container;
  let root;
  let outside;
  let onFinish;

  const dialog = () => container.querySelector('[role="dialog"]');
  const buttonByText = (text) =>
    Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes(text),
    );

  async function press(key, init = {}) {
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    await act(async () => {
      document.activeElement.dispatchEvent(event);
    });
    return event;
  }

  async function click(button) {
    await act(async () => {
      button.click();
    });
  }

  beforeEach(async () => {
    api.getGpuPackages.mockResolvedValue({ packages: [] });
    localStorage.clear();
    outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    onFinish = vi.fn();
    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={onFinish} />);
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    outside.remove();
    vi.clearAllMocks();
  });

  it("moves focus into the dialog on open and on every step change", async () => {
    expect(document.activeElement).toBe(dialog());

    buttonByText("Continue").focus();
    await click(buttonByText("Continue"));
    expect(container.textContent).toContain("Step 2 of 5");
    expect(document.activeElement).toBe(dialog());
  });

  it("wraps Tab and Shift+Tab inside the dialog", async () => {
    const first = container.querySelector('[title="Skip onboarding"]');
    const last = buttonByText("Continue");

    last.focus();
    expect((await press("Tab")).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(last);

    dialog().focus();
    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("leaves Tab to the browser between controls inside the dialog", async () => {
    await click(buttonByText("Continue"));
    buttonByText("Back").focus();
    expect((await press("Tab")).defaultPrevented).toBe(false);
  });

  it("pulls focus back when it has escaped the dialog", async () => {
    outside.focus();
    await press("Tab");
    expect(document.activeElement).toBe(
      container.querySelector('[title="Skip onboarding"]'),
    );
  });

  it("closes without the sample draft on Escape", async () => {
    await press("Escape");
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledWith(
      expect.objectContaining({ loadSample: false }),
    );
    expect(localStorage.getItem("lexicon:aiSetupDone")).toBe("true");
  });

  it("yields Escape and Tab to a dialog opened on top of it", async () => {
    const nested = document.createElement("div");
    nested.setAttribute("role", "dialog");
    const nestedButton = document.createElement("button");
    nested.appendChild(nestedButton);
    dialog().appendChild(nested);

    await press("Escape");
    expect(onFinish).not.toHaveBeenCalled();

    await press("Tab");
    expect(document.activeElement).toBe(nestedButton);
    nested.remove();
  });

  it("closes only the language list on the first Escape", async () => {
    await click(buttonByText("Continue"));
    const trigger = buttonByText("English");
    await click(trigger);
    const search = container.querySelector(
      'input[placeholder="Search languages..."]',
    );
    search.focus();

    await press("Escape");
    expect(
      container.querySelector('input[placeholder="Search languages..."]'),
    ).toBeNull();
    expect(onFinish).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    await press("Escape");
    expect(onFinish).toHaveBeenCalledTimes(1);
  });
});

describe("OnboardingModal Step 4 actions", () => {
  let container;
  let root;

  const buttonByText = (text) =>
    Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent.includes(text),
    );

  async function openStep4() {
    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={vi.fn()} />);
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        buttonByText("Continue").click();
      });
    }
    expect(container.textContent).toContain("Step 4 of 5");
  }

  function expectOutsideScrollArea(label) {
    const button = buttonByText(label);
    expect(button, label).toBeTruthy();
    expect(button.closest('[role="dialog"]'), label).not.toBeNull();
    expect(button.closest(".lex-scroll"), label).toBeNull();
  }

  beforeEach(() => {
    api.getGpuPackages.mockResolvedValue({ packages: [] });
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("keeps Back, Skip and Download visible outside the scrolling body", async () => {
    await openStep4();
    for (const label of ["Back", "Skip AI Setup", "Download & Enable Lex"]) {
      expectOutsideScrollArea(label);
    }

    await act(async () => {
      buttonByText("Back").click();
    });
    expect(container.textContent).toContain("Step 3 of 5");
    expect(buttonByText("Skip AI Setup")).toBeUndefined();
  });

  it("keeps Continue visible outside the scrolling body when a model is ready", async () => {
    const ready = {
      models_ready: { "2b": true },
      preference: { backend: "auto", model_key: "2b" },
      active_backend: "bundled",
    };
    api.getAiStatus.mockResolvedValueOnce(ready);
    await openStep4();
    expectOutsideScrollArea("Continue");

    await act(async () => {
      buttonByText("Continue").click();
    });
    expect(container.textContent).toContain("Step 5 of 5");
  });
});

describe("OnboardingModal Dynamic GPU Acceleration Step", () => {
  let container;
  let root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    localStorage.clear();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it("shows 5 steps and skips GPU step when no GPU packages are available", async () => {
    api.getGpuPackages.mockResolvedValue({ packages: [] });

    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={vi.fn()} />);
    });

    expect(container.textContent).toContain("Step 1 of 5");
  });

  it("shows 5 steps and skips GPU step when GPU packages are already installed", async () => {
    api.getGpuPackages.mockResolvedValue({
      packages: [
        {
          id: "cuda",
          name: "NVIDIA CUDA 12.4 Acceleration Pack",
          installed: true,
          recommended: true,
        },
      ],
    });

    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={vi.fn()} />);
    });

    expect(container.textContent).toContain("Step 1 of 5");
  });

  it("shows 6 steps and includes GPU step when an uninstalled GPU package is detected", async () => {
    api.getGpuPackages.mockResolvedValue({
      packages: [
        {
          id: "cuda",
          name: "NVIDIA CUDA 12.4 Acceleration Pack",
          backend: "CUDA",
          vendor: "NVIDIA",
          download_size_bytes: 536551897,
          installed: false,
          recommended: true,
          description: "Enables Tensor Core and fast VRAM offload on NVIDIA GeForce / RTX GPUs.",
        },
      ],
    });

    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={vi.fn()} />);
    });

    expect(container.textContent).toContain("Step 1 of 6");
  });

  it("navigates to Step 5, displays GPU package info, and starts download", async () => {
    const pkg = {
      id: "cuda",
      name: "NVIDIA CUDA 12.4 Acceleration Pack",
      backend: "CUDA",
      vendor: "NVIDIA",
      download_size_bytes: 536551897,
      installed: false,
      recommended: true,
      description: "Enables Tensor Core and fast VRAM offload on NVIDIA GeForce / RTX GPUs.",
    };
    api.getGpuPackages.mockResolvedValue({ packages: [pkg] });
    api.installGpuPackage.mockResolvedValue({ package: "cuda", state: "downloading" });

    const eventListener = vi.fn();
    window.addEventListener("lexicon:gpu-download-start", eventListener);

    await act(async () => {
      root.render(<OnboardingModal onClose={vi.fn()} onFinish={vi.fn()} />);
    });

    // Advance from Step 1 -> 2 -> 3 -> 4
    for (let i = 1; i <= 3; i++) {
      const continueBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.includes("Continue")
      );
      expect(continueBtn).toBeTruthy();
      await act(async () => {
        continueBtn.click();
      });
    }

    // Step 4 is ModelManager: click "Skip AI Setup" or "Continue" to go to Step 5
    const skipAiBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Skip AI Setup")
    );
    expect(skipAiBtn).toBeTruthy();
    await act(async () => {
      skipAiBtn.click();
    });

    expect(container.textContent).toContain("Step 5 of 6");
    expect(container.textContent).toContain("GPU Hardware Acceleration");
    expect(container.textContent).toContain("NVIDIA CUDA 12.4 Acceleration Pack");

    // Click "Download & Enable GPU Acceleration"
    const dlBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Download & Enable GPU Acceleration")
    );
    expect(dlBtn).toBeTruthy();
    await act(async () => {
      dlBtn.click();
    });

    expect(api.installGpuPackage).toHaveBeenCalledWith("cuda");
    expect(eventListener).toHaveBeenCalled();

    // Click "Continue" to advance to Step 6
    const continueBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Continue")
    );
    expect(continueBtn).toBeTruthy();
    await act(async () => {
      continueBtn.click();
    });

    expect(container.textContent).toContain("Step 6 of 6");
    expect(container.textContent).toContain("You're Ready to Write!");

    window.removeEventListener("lexicon:gpu-download-start", eventListener);
  });

  it("uses lexicon:language over dead lexicon:settings and does not write lexicon:settings", async () => {
    api.getGpuPackages.mockResolvedValue({ packages: [] });
    localStorage.setItem("lexicon:language", "de-DE");
    localStorage.setItem("lexicon:settings", JSON.stringify({ language: "fr", liveProofread: false }));
    const onLanguageChange = vi.fn();
    const onFinish = vi.fn();

    await act(async () => {
      root.render(
        <OnboardingModal
          onClose={vi.fn()}
          onLanguageChange={onLanguageChange}
          onFinish={onFinish}
        />
      );
    });

    // Advance to Step 2 (Language & Typography)
    const step1Continue = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Continue")
    );
    await act(async () => {
      step1Continue.click();
    });

    // Must ignore dead lexicon:settings ("fr") and display "de-DE" ("German (Germany)")
    expect(container.textContent).toContain("German");

    // Clear legacy lexicon:settings to prove selecting a language no longer writes it
    localStorage.removeItem("lexicon:settings");

    const pickerBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("German")
    );
    expect(pickerBtn).toBeTruthy();
    await act(async () => {
      pickerBtn.click();
    });

    const ukBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("English (United Kingdom)")
    );
    expect(ukBtn).toBeTruthy();
    await act(async () => {
      ukBtn.click();
    });

    expect(localStorage.getItem("lexicon:language")).toBe("en-GB");
    expect(localStorage.getItem("lexicon:settings")).toBeNull();
    expect(onLanguageChange).toHaveBeenCalledWith("en-GB");

    // Step 2 -> 3 -> 4 -> 5 ("You're Ready to Write!")
    for (let i = 0; i < 2; i++) {
      const btn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Continue")
      );
      await act(async () => {
        btn.click();
      });
    }
    const skipAi = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Skip AI Setup")
    );
    await act(async () => {
      skipAi.click();
    });

    const sampleBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Start Writing with Sample Draft")
    );
    await act(async () => {
      sampleBtn.click();
    });

    expect(onFinish).toHaveBeenCalledWith({ loadSample: true, language: "en-GB" });
  });
});
