// @vitest-environment jsdom
import { act } from "react";
import React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Mock the API module
vi.mock("../api.js", () => ({
  getAiStatus: vi.fn(),
  getAiStatusLite: vi.fn(),
  downloadModel: vi.fn(),
  getModelStatus: vi.fn(),
  cancelModelDownload: vi.fn(),
  deleteModel: vi.fn(),
  cleanupLegacyModel: vi.fn(),
  setAiPreference: vi.fn(),
  loadAiModel: vi.fn(),
  unloadAiModel: vi.fn(),
}));

import * as api from "../api.js";
import ModelManager, {
  needsPlaintextLmStudioWarning,
} from "../ModelManager.jsx";

describe("ModelManager Upgrade Popover & Storage Migration", () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  it("shows an arrows-clockwise Phosphor icon button (not literal text Upgrade) next to Delete", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: true,
      accuracy_gain: "+185%",
      size_diff: "+1.4 GB",
      upgrade_model_key: "2b",
      upgrade_tier_name: "Standard",
      models_ready: { "2b": true, "0.8b": false },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {
        "2b": {
          upgrade_available: true,
          accuracy_gain: "+185%",
          size_diff: "+1.4 GB",
          tier_name: "Standard",
          reclaim_size: "1.4 GB",
        },
        "0.8b": { upgrade_available: false },
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    // Find the Standard tier card
    const standardCard = Array.from(container.querySelectorAll('[role="button"]')).find((el) =>
      el.textContent.includes("Standard")
    );
    expect(standardCard).toBeDefined();

    // Verify Delete button exists as Phosphor trash-simple icon button
    const deleteBtn = standardCard.querySelector('[data-testid="delete-button-2b"]');
    expect(deleteBtn).not.toBeNull();
    expect(deleteBtn.querySelector("svg")).not.toBeNull();
    expect(deleteBtn.textContent.trim()).toBe("");
    expect(deleteBtn.getAttribute("aria-label")).toContain("Delete");

    // Verify Upgrade icon button exists next to Delete button
    const upgradeBtn = standardCard.querySelector('[data-testid="upgrade-button-2b"]');
    expect(upgradeBtn).not.toBeNull();
    // It should have an SVG icon (Phosphor arrows-clockwise)
    expect(upgradeBtn.querySelector("svg")).not.toBeNull();
    // It must NOT have the literal word "Upgrade" inside the button's visible text content
    expect(upgradeBtn.textContent.trim()).toBe("");
    expect(upgradeBtn.getAttribute("aria-label")).toContain("Upgrade");
  });

  it("shows upgrade icon button on BOTH Standard and Light cards when both legacy models are installed", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: true,
      accuracy_gain: "+185%",
      size_diff: "+1.4 GB",
      upgrade_model_key: "2b",
      upgrade_tier_name: "Standard",
      models_ready: { "2b": true, "0.8b": true },
      model_key: "2b", // Standard is selected
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {
        "2b": {
          upgrade_available: true,
          accuracy_gain: "+185%",
          size_diff: "+1.4 GB",
          tier_name: "Standard",
          reclaim_size: "1.4 GB",
        },
        "0.8b": {
          upgrade_available: true,
          accuracy_gain: "+140%",
          size_diff: "+320 MB",
          tier_name: "Light",
          reclaim_size: "840 MB",
        },
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    // Verify Standard card has upgrade button
    const standardUpgradeBtn = container.querySelector('[data-testid="upgrade-button-2b"]');
    expect(standardUpgradeBtn).not.toBeNull();

    // Verify Light card ALSO has upgrade button even though Standard is selected!
    const lightUpgradeBtn = container.querySelector('[data-testid="upgrade-button-0.8b"]');
    expect(lightUpgradeBtn).not.toBeNull();
  });

  it("opens popover when Upgrade icon is clicked and closes on Keep Current", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: true,
      accuracy_gain: "+185%",
      size_diff: "+1.4 GB",
      upgrade_model_key: "2b",
      upgrade_tier_name: "Standard",
      models_ready: { "2b": true },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {
        "2b": {
          upgrade_available: true,
          accuracy_gain: "+185%",
          size_diff: "+1.4 GB",
          tier_name: "Standard",
        },
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    // Popover should not be visible initially
    expect(container.querySelector('[data-testid="upgrade-popover"]')).toBeNull();

    // Click Upgrade icon button on the Standard tier card
    const cardUpgradeBtn = container.querySelector('[data-testid="upgrade-button-2b"]');
    expect(cardUpgradeBtn).not.toBeNull();

    await act(async () => {
      cardUpgradeBtn.click();
    });

    // Popover is now visible!
    const popover = container.querySelector('[data-testid="upgrade-popover"]');
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain("Improved AI Model Available");
    expect(popover.textContent).toContain("+185% higher grammar accuracy");
    expect(popover.textContent).toContain("+1.4 GB storage difference");
    // Ensure no raw model filenames
    expect(popover.textContent).not.toContain("Qwen");
    expect(popover.textContent).not.toContain("GGUF");

    // Click Keep Current in the popover
    const keepBtn = Array.from(popover.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Keep Current")
    );
    expect(keepBtn).toBeDefined();

    await act(async () => {
      keepBtn.click();
    });

    // Popover goes away!
    expect(container.querySelector('[data-testid="upgrade-popover"]')).toBeNull();
  });

  it("exposes the upgrade prompt as a dialog and closes it with Escape", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: true,
      models_ready: { "2b": true },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {
        "2b": {
          upgrade_available: true,
          accuracy_gain: "+185%",
          size_diff: "+1.4 GB",
          tier_name: "Standard",
        },
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });
    await act(async () => {
      container.querySelector('[data-testid="upgrade-button-2b"]').click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe("upgrade-popover-title");
    expect(dialog.querySelector("#upgrade-popover-title")).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(container.querySelector('[data-testid="upgrade-popover"]')).toBeNull();
  });

  it("cleans the upgrade polling interval when unmounted", async () => {
    vi.useFakeTimers();
    try {
      api.getAiStatus.mockResolvedValue({
        upgrade_available: true,
        models_ready: { "2b": true },
        model_key: "2b",
        preference: { backend: "bundled", model_key: "2b" },
        tier_upgrades: {
          "2b": {
            upgrade_available: true,
            accuracy_gain: "+185%",
            size_diff: "+1.4 GB",
            tier_name: "Standard",
          },
        },
      });
      api.downloadModel.mockImplementation(() => new Promise(() => {}));

      await act(async () => {
        root.render(<ModelManager mode="settings" />);
      });
      await act(async () => {
        container.querySelector('[data-testid="upgrade-button-2b"]').click();
      });
      await act(async () => {
        const upgradeButton = Array.from(container.querySelectorAll("button")).find(
          (button) => button.textContent.includes("Upgrade Model"),
        );
        upgradeButton.click();
      });

      api.getModelStatus.mockClear();
      root.unmount();
      await act(async () => {
        vi.advanceTimersByTime(1200);
      });

      expect(api.getModelStatus).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("allows cancelling the upgrade while download is in-flight", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: true,
      accuracy_gain: "+185%",
      size_diff: "+1.4 GB",
      upgrade_model_key: "2b",
      upgrade_tier_name: "Standard",
      models_ready: { "2b": true },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {
        "2b": {
          upgrade_available: true,
          accuracy_gain: "+185%",
          size_diff: "+1.4 GB",
          tier_name: "Standard",
          reclaim_size: "1.4 GB",
        },
      },
    });

    let resolveDownload;
    api.downloadModel.mockImplementation(() => new Promise((resolve) => {
      resolveDownload = resolve;
    }));
    api.cancelModelDownload.mockResolvedValue({ cancelled: true });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    // Open popover
    const cardUpgradeBtn = container.querySelector('[data-testid="upgrade-button-2b"]');
    await act(async () => {
      cardUpgradeBtn.click();
    });

    const popover = container.querySelector('[data-testid="upgrade-popover"]');
    const modalUpgradeBtn = Array.from(popover.querySelectorAll("button")).find(
      (b) => b.textContent.includes("Upgrade Model")
    );

    // Start upgrade download
    await act(async () => {
      modalUpgradeBtn.click();
    });

    // Cancel button should be visible during download
    const cancelUpgradeBtn = popover.querySelector('[data-testid="cancel-upgrade-button"]');
    expect(cancelUpgradeBtn).not.toBeNull();
    expect(cancelUpgradeBtn.textContent).toContain("Cancel");

    // Click Cancel
    await act(async () => {
      cancelUpgradeBtn.click();
    });

    expect(api.cancelModelDownload).toHaveBeenCalledWith("2b");

    // Clean up unresolved promise
    if (resolveDownload) {
      await act(async () => {
        resolveDownload({ state: "cancelled" });
      });
    }
  });

  it("downloads new model, verifies it, deletes old model, and displays completion inside popover", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: true,
      accuracy_gain: "+185%",
      size_diff: "+1.4 GB",
      upgrade_model_key: "2b",
      upgrade_tier_name: "Standard",
      models_ready: { "2b": true },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {
        "2b": {
          upgrade_available: true,
          accuracy_gain: "+185%",
          size_diff: "+1.4 GB",
          tier_name: "Standard",
          reclaim_size: "1.4 GB",
        },
      },
    });

    api.downloadModel.mockResolvedValue({
      state: "ready",
      bytes_done: 3013027808,
      bytes_total: 3013027808,
      legacy_reclaimed: true,
      reclaimed_message: "Upgrade complete! Removed previous model file to reclaim 1.4 GB of disk space.",
    });

    api.getModelStatus.mockResolvedValue({
      state: "ready",
      bytes_done: 3013027808,
      bytes_total: 3013027808,
    });

    const onPreferenceChange = vi.fn();

    await act(async () => {
      root.render(<ModelManager mode="settings" onPreferenceChange={onPreferenceChange} />);
    });

    // Open popover from tier card
    const cardUpgradeBtn = container.querySelector('[data-testid="upgrade-button-2b"]');
    await act(async () => {
      cardUpgradeBtn.click();
    });

    const popover = container.querySelector('[data-testid="upgrade-popover"]');
    const modalUpgradeBtn = Array.from(popover.querySelectorAll("button")).find(
      (b) => b.textContent.includes("Upgrade Model") || b.textContent.trim() === "Upgrade"
    );

    await act(async () => {
      modalUpgradeBtn.click();
    });

    expect(api.downloadModel).toHaveBeenCalledWith("2b");

    // Inside the popover, shows Upgrade complete message!
    expect(popover.textContent).toContain(
      "Upgrade complete! Removed previous model file to reclaim 1.4 GB of disk space."
    );

    // Done button closes the popover
    const doneBtn = Array.from(popover.querySelectorAll("button")).find((b) =>
      b.textContent.includes("Done") || b.textContent.includes("Close")
    );
    expect(doneBtn).toBeDefined();

    await act(async () => {
      doneBtn.click();
    });

    expect(container.querySelector('[data-testid="upgrade-popover"]')).toBeNull();
  });

  it("renders all 3 model tiers (Light, Standard, Quality) with accurate sizes", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: false,
      models_ready: { "2b": false, "0.8b": false, quality: false },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      tier_upgrades: {},
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    const tierCards = Array.from(container.querySelectorAll('[role="button"]'));
    const standardCard = tierCards.find((el) => el.textContent.includes("Standard"));
    const lightCard = tierCards.find((el) => el.textContent.includes("Light"));
    const qualityCard = tierCards.find((el) => el.textContent.includes("Quality"));

    expect(standardCard).toBeDefined();
    expect(lightCard).toBeDefined();
    expect(qualityCard).toBeDefined();

    // Verify sizes and VRAM recommendations in copy
    expect(standardCard.textContent).toContain("~3.0 GB");
    expect(standardCard.textContent).toContain("Fits ~6 GB VRAM");
    expect(lightCard.textContent).toContain("~1.15 GB");
    expect(lightCard.textContent).toContain("Fits ~2 GB VRAM");
    expect(qualityCard.textContent).toContain("~16.5 GB");
    expect(qualityCard.textContent).toContain("Needs ~18 GB VRAM");
  });

  it("allows selecting Quality tier and triggers preference change when installed", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: false,
      models_ready: { "2b": true, "0.8b": false, quality: true },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b", device: "gpu" },
      tier_upgrades: {},
    });

    const onPreferenceChange = vi.fn();

    await act(async () => {
      root.render(<ModelManager mode="settings" onPreferenceChange={onPreferenceChange} />);
    });

    const tierCards = Array.from(container.querySelectorAll('[role="button"]'));
    const qualityCard = tierCards.find((el) => el.textContent.includes("Quality"));

    await act(async () => {
      qualityCard.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onPreferenceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        backend: "bundled",
        model_key: "quality",
      })
    );
  });

  it("renders recommended tier badge on the recommended tier card based on hardware", async () => {    api.getAiStatus.mockResolvedValue({
      upgrade_available: false,
      models_ready: { "2b": true },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b", device: "gpu" },
      hardware: {
        recommended_tier: {
          key: "2b",
          label: "Standard",
          badge: "Recommended for your hardware",
          reason: "Fits 100% in VRAM",
        },
      },
      gpu_info: {
        has_gpu: true,
        gpu_name: "NVIDIA GeForce RTX 4070 SUPER",
        vram_gb: 11.99,
        recommended_tier: { key: "2b" },
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    const badge = container.querySelector('[data-testid="recommended-tier-2b"]');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain("Recommended");
  });

  it("pre-selects the hardware-recommended tier when no model is installed yet", async () => {
    api.getAiStatus.mockResolvedValue({
      upgrade_available: false,
      models_ready: { "0.8b": false, "2b": false, quality: false },
      model_key: "2b",
      preference: { backend: "auto", model_key: "2b", device: "cpu" },
      hardware: {
        recommended_tier: {
          key: "0.8b",
          label: "Light",
          badge: "Recommended for your hardware",
        },
      },
      gpu_info: {
        has_gpu: false,
        recommended_tier: { key: "0.8b" },
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="onboarding" />);
    });

    const lightCard = Array.from(container.querySelectorAll('[role="button"]')).find((el) =>
      el.textContent.includes("Light")
    );
    const standardCard = Array.from(container.querySelectorAll('[role="button"]')).find((el) =>
      el.textContent.includes("Standard")
    );
    expect(lightCard?.getAttribute("aria-pressed")).toBe("true");
    expect(standardCard?.getAttribute("aria-pressed")).toBe("false");
  });
});

describe("ModelManager tier switching feedback", () => {
  let container;
  let root;

  function statusWith(prefKey) {
    return {
      ollama_available: false,
      lmstudio_available: false,
      lmstudio_server_available: false,
      lmstudio_auth_required: false,
      lmstudio_models: [],
      lmstudio_loaded_models: [],
      models_ready: { "2b": true, quality: true, "0.8b": true },
      model_key: prefKey,
      active_backend: "bundled",
      preference: { backend: "bundled", model_key: prefKey },
    };
  }

  function tierCard(name) {
    return Array.from(container.querySelectorAll('[role="button"]')).find(
      (el) => el.textContent.includes(name),
    );
  }

  async function mountManager(onPreferenceChange) {
    api.getAiStatus.mockResolvedValue(statusWith("2b"));
    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          onPreferenceChange={onPreferenceChange}
          onConfigured={vi.fn()}
        />,
      );
    });
    expect(api.getAiStatus).toHaveBeenCalledTimes(1);
  }

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("shows Switching to Quality while the save is in flight", async () => {
    let resolveSave;
    const gate = new Promise((resolve) => {
      resolveSave = resolve;
    });
    const onPreferenceChange = vi.fn(() => gate);
    await mountManager(onPreferenceChange);

    await act(async () => {
      tierCard("Quality").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });

    expect(onPreferenceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        backend: "bundled",
        model_key: "quality",
        device: "gpu",
      }),
    );
    expect(onPreferenceChange.mock.calls[0][0]).not.toHaveProperty("lmstudio_url");
    expect(container.textContent).toContain("Switching to Quality");
    expect(api.getAiStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave({});
    });
  });

  it("refreshes only after the save resolves, then shows the new tier", async () => {
    let resolveSave;
    const gate = new Promise((resolve) => {
      resolveSave = resolve;
    });
    await mountManager(vi.fn(() => gate));

    await act(async () => {
      tierCard("Quality").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    expect(api.getAiStatus).toHaveBeenCalledTimes(1);

    api.getAiStatus.mockResolvedValueOnce(statusWith("quality"));
    await act(async () => {
      resolveSave({});
    });

    expect(api.getAiStatus).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Using local model · Quality");
    expect(container.textContent).not.toContain("Switching to");
  });

  it("labels the active tier from saved preference, not the local pick", async () => {
    let resolveSave;
    const gate = new Promise((resolve) => {
      resolveSave = resolve;
    });
    await mountManager(vi.fn(() => gate));

    expect(container.textContent).toContain("Standard is installed and active.");

    await act(async () => {
      tierCard("Quality").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    expect(container.textContent).toContain("Standard is installed and active.");
    expect(container.textContent).not.toContain("Quality is installed and active.");

    api.getAiStatus.mockResolvedValueOnce(statusWith("quality"));
    await act(async () => {
      resolveSave({});
    });
    expect(container.textContent).toContain("Quality is installed and active.");
  });

  it("clears the switching flag when the save fails", async () => {
    await mountManager(vi.fn(() => Promise.reject(new Error("nope"))));

    await act(async () => {
      tierCard("Quality").dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });

    expect(container.textContent).not.toContain("Switching to");
    expect(api.getAiStatus).toHaveBeenCalledTimes(2);
  });
});

describe("ModelManager seeded status", () => {
  let container;
  let root;

  function seedWith(prefKey) {
    return {
      ollama_available: false,
      lmstudio_available: false,
      lmstudio_server_available: false,
      lmstudio_auth_required: false,
      lmstudio_models: [],
      lmstudio_loaded_models: [],
      models_ready: { "2b": true, quality: true, "0.8b": true },
      model_key: prefKey,
      active_backend: "bundled",
      preference: { backend: "bundled", model_key: prefKey },
    };
  }

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("paints the known answer at once with no checking row", async () => {
    let resolveRefresh;
    api.getAiStatus.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRefresh = () => resolve(seedWith("quality"));
        }),
    );
    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          initialStatus={seedWith("quality")}
          onPreferenceChange={vi.fn()}
          onConfigured={vi.fn()}
        />,
      );
    });
    expect(container.textContent).toContain("Using local model · Quality");
    expect(container.textContent).not.toContain("Checking AI status");
    expect(api.getAiStatus).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveRefresh();
    });
    expect(container.textContent).toContain("Using local model · Quality");
  });

  it("refreshes quietly when the seed is stale", async () => {
    api.getAiStatus.mockResolvedValue(seedWith("quality"));
    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          initialStatus={seedWith("2b")}
          onPreferenceChange={vi.fn()}
          onConfigured={vi.fn()}
        />,
      );
    });
    expect(container.textContent).toContain("Using local model · Quality");
    expect(container.textContent).not.toContain("Checking AI status");
  });

  it("keeps the seed when the background refresh fails", async () => {
    api.getAiStatus.mockRejectedValue(new Error("offline"));
    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          initialStatus={seedWith("2b")}
          onPreferenceChange={vi.fn()}
          onConfigured={vi.fn()}
        />,
      );
    });
    expect(container.textContent).toContain("Using local model · Standard");
  });
});

describe("ModelManager Memory Residency and Eager Switching", () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function memoryStatus({ isLoaded = false, loadedKey = null, prefKey = "2b" } = {}) {
    return {
      ollama_available: false,
      lmstudio_available: false,
      models_ready: { "2b": true, quality: true, "0.8b": true },
      model_key: prefKey,
      is_model_loaded: isLoaded,
      loaded_model_key: loadedKey,
      preference: { backend: "bundled", model_key: prefKey, device: "gpu" },
    };
  }

  it("displays Active badge when model is resident in RAM/VRAM", async () => {
    api.getAiStatus.mockResolvedValue(
      memoryStatus({ isLoaded: true, loadedKey: "2b", prefKey: "2b" })
    );

    await act(async () => {
      root.render(<ModelManager mode="settings" onPreferenceChange={vi.fn()} />);
    });

    const standardStatus = container.querySelector('[data-testid="tier-status-2b"]');
    expect(standardStatus?.textContent).toContain("Active");
    expect(container.textContent).toContain("Active in memory");
    expect(container.querySelector('[data-testid="unload-model-button"]')).not.toBeNull();
  });

  it("displays Installed badge and Load button when model is idle", async () => {
    api.getAiStatus.mockResolvedValue(
      memoryStatus({ isLoaded: false, loadedKey: null, prefKey: "2b" })
    );

    await act(async () => {
      root.render(<ModelManager mode="settings" onPreferenceChange={vi.fn()} />);
    });

    const standardStatus = container.querySelector('[data-testid="tier-status-2b"]');
    expect(standardStatus?.textContent).toContain("Installed");
    expect(standardStatus?.textContent).not.toContain("Loaded in memory");
    expect(container.textContent).toContain("Idle");
    expect(container.querySelector('[data-testid="load-model-button"]')).not.toBeNull();
  });

  it("clicking Unload from memory calls unloadAiModel and refreshes", async () => {
    api.getAiStatus
      .mockResolvedValueOnce(memoryStatus({ isLoaded: true, loadedKey: "2b", prefKey: "2b" }))
      .mockResolvedValueOnce(memoryStatus({ isLoaded: false, loadedKey: null, prefKey: "2b" }));
    api.unloadAiModel.mockResolvedValue({ unloaded: "llm" });

    await act(async () => {
      root.render(<ModelManager mode="settings" onPreferenceChange={vi.fn()} />);
    });

    const unloadBtn = container.querySelector('[data-testid="unload-model-button"]');
    expect(unloadBtn).not.toBeNull();

    await act(async () => {
      unloadBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(api.unloadAiModel).toHaveBeenCalledTimes(1);
    expect(api.getAiStatus).toHaveBeenCalledTimes(2);
  });

  it("clicking an installed tier eagerly saves preference and calls loadAiModel", async () => {
    api.getAiStatus
      .mockResolvedValueOnce(memoryStatus({ isLoaded: true, loadedKey: "2b", prefKey: "2b" }))
      .mockResolvedValueOnce(memoryStatus({ isLoaded: true, loadedKey: "quality", prefKey: "quality" }));
    api.loadAiModel.mockResolvedValue({ loaded: true, model_key: "quality" });
    const onPref = vi.fn().mockResolvedValue({});

    await act(async () => {
      root.render(<ModelManager mode="settings" onPreferenceChange={onPref} />);
    });

    // Find the Quality card
    const qualityHeading = Array.from(container.querySelectorAll("span")).find(
      (el) => el.textContent === "Quality"
    );
    const qualityCard = qualityHeading?.closest('[role="button"]');
    expect(qualityCard).not.toBeNull();

    await act(async () => {
      qualityCard.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onPref).toHaveBeenCalledWith(
      expect.objectContaining({
        backend: "bundled",
        model_key: "quality",
      })
    );
    expect(api.loadAiModel).toHaveBeenCalledWith("quality");
  });

  it("restores download progress when initialStatus has active_download", async () => {
    api.getAiStatus.mockResolvedValue({
      models_ready: { "2b": false },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
      active_download: {
        model_key: "2b",
        state: "downloading",
        bytes_done: 1200000000,
        bytes_total: 3000000000,
      },
    });

    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          initialStatus={{
            models_ready: { "2b": false },
            model_key: "2b",
            active_download: {
              model_key: "2b",
              state: "downloading",
              bytes_done: 1200000000,
              bytes_total: 3000000000,
            },
          }}
        />
      );
    });

    expect(container.textContent).toContain("Downloading model");
    expect(container.textContent).toContain("1200 / 3000 MB");
  });

  it("updates download state and progress when activeDownload prop changes", async () => {
    api.getAiStatus.mockResolvedValue({
      models_ready: { "2b": false },
      model_key: "2b",
      preference: { backend: "bundled", model_key: "2b" },
    });

    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          activeDownload={{
            isDownloading: true,
            modelKey: "2b",
            bytesDone: 1500000000,
            bytesTotal: 3000000000,
          }}
        />
      );
    });

    expect(container.textContent).toContain("Downloading model");
    expect(container.textContent).toContain("1500 / 3000 MB");
  });

  it("polls /ai/status/lite every 8s while loaded and preserves initial metadata", async () => {
    vi.useFakeTimers();
    try {
      api.getAiStatus.mockResolvedValueOnce({
        ...memoryStatus({ isLoaded: true, loadedKey: "2b", prefKey: "2b" }),
        hardware: {
          recommended_tier: {
            key: "2b",
            label: "Standard",
            badge: "Recommended for your hardware",
          },
        },
        gpu_info: {
          recommended_tier: { key: "2b" },
        },
        tier_upgrades: {
          "2b": {
            upgrade_available: true,
            tier_name: "Standard",
            accuracy_gain: "+185%",
            size_diff: "+1.4 GB",
          },
        },
      });

      api.getAiStatusLite
        .mockResolvedValueOnce({
          ...memoryStatus({ isLoaded: true, loadedKey: "2b", prefKey: "2b" }),
        })
        .mockResolvedValueOnce({
          ...memoryStatus({ isLoaded: false, loadedKey: null, prefKey: "2b" }),
        });

      await act(async () => {
        root.render(<ModelManager mode="settings" onPreferenceChange={vi.fn()} />);
      });

      expect(api.getAiStatus).toHaveBeenCalledTimes(1);
      expect(api.getAiStatusLite).toHaveBeenCalledTimes(0);
      expect(container.querySelector('[data-testid="recommended-tier-2b"]')?.textContent).toContain(
        "Recommended"
      );
      expect(container.querySelector('[data-testid="upgrade-button-2b"]')).not.toBeNull();
      expect(container.textContent).toContain("Active in memory");

      // First 8s tick uses lite endpoint and keeps full hardware/upgrade metadata intact
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });

      expect(api.getAiStatus).toHaveBeenCalledTimes(1);
      expect(api.getAiStatusLite).toHaveBeenCalledTimes(1);
      expect(container.querySelector('[data-testid="recommended-tier-2b"]')?.textContent).toContain(
        "Recommended"
      );
      expect(container.querySelector('[data-testid="upgrade-button-2b"]')).not.toBeNull();
      expect(container.textContent).toContain("Active in memory");

      // Second 8s tick observes backend auto-unload and flips UI to Idle
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });

      expect(api.getAiStatus).toHaveBeenCalledTimes(1);
      expect(api.getAiStatusLite).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain("Idle");
      expect(container.querySelector('[data-testid="load-model-button"]')).not.toBeNull();

      // Interval stops once is_model_loaded becomes false
      await act(async () => {
        await vi.advanceTimersByTimeAsync(16000);
      });
      expect(api.getAiStatusLite).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });

  it("keeps polling /ai/status/lite smoothly when a transient poll fails", async () => {
    vi.useFakeTimers();
    try {
      api.getAiStatus.mockResolvedValueOnce(
        memoryStatus({ isLoaded: true, loadedKey: "2b", prefKey: "2b" })
      );
      api.getAiStatusLite
        .mockRejectedValueOnce(new Error("transient timeout"))
        .mockResolvedValueOnce(
          memoryStatus({ isLoaded: false, loadedKey: null, prefKey: "2b" })
        );

      await act(async () => {
        root.render(<ModelManager mode="settings" onPreferenceChange={vi.fn()} />);
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });
      expect(api.getAiStatusLite).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("Active in memory");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });
      expect(api.getAiStatusLite).toHaveBeenCalledTimes(2);
      expect(container.textContent).toContain("Idle");
    } finally {
      await act(async () => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });

  it("polls resumed active_download model_key instead of stale initial modelKey closure", async () => {
    vi.useFakeTimers();
    const onPref = vi.fn().mockResolvedValue({});
    try {
      api.getAiStatus.mockResolvedValueOnce({
        ollama_available: false,
        lmstudio_available: false,
        models_ready: { "2b": false, "0.8b": false, quality: false },
        model_key: "2b",
        preference: { backend: "bundled", model_key: "2b", device: "gpu" },
        active_download: {
          model_key: "0.8b",
          state: "downloading",
          bytes_done: 400000000,
          bytes_total: 1150000000,
        },
      });
      api.getModelStatus
        .mockResolvedValueOnce({
          state: "downloading",
          bytes_done: 600000000,
          bytes_total: 1150000000,
        })
        .mockResolvedValueOnce({
          state: "ready",
          bytes_done: 1150000000,
          bytes_total: 1150000000,
        });

      await act(async () => {
        root.render(
          <ModelManager
            mode="settings"
            initialStatus={{
              models_ready: { "2b": false, "0.8b": false },
              model_key: "2b",
              preference: { backend: "bundled", model_key: "2b" },
            }}
            onPreferenceChange={onPref}
          />
        );
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(api.getModelStatus).toHaveBeenCalledWith("0.8b");
      expect(api.getModelStatus).not.toHaveBeenCalledWith("2b");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(onPref).toHaveBeenCalledWith(
        expect.objectContaining({
          backend: "bundled",
          model_key: "0.8b",
        })
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });

  it("polls activeDownload.modelKey explicitly when activeDownload prop transitions tier", async () => {
    vi.useFakeTimers();
    try {
      api.getAiStatus.mockResolvedValue({
        ollama_available: false,
        lmstudio_available: false,
        models_ready: { "2b": false, "0.8b": false, quality: false },
        model_key: "2b",
        preference: { backend: "bundled", model_key: "2b" },
      });
      api.getModelStatus.mockResolvedValue({
        state: "downloading",
        bytes_done: 1000000000,
        bytes_total: 16500000000,
      });

      await act(async () => {
        root.render(
          <ModelManager
            mode="settings"
            initialStatus={{
              models_ready: { "2b": false, "0.8b": false, quality: false },
              model_key: "2b",
            }}
            onPreferenceChange={vi.fn()}
          />
        );
      });

      await act(async () => {
        root.render(
          <ModelManager
            mode="settings"
            initialStatus={{
              models_ready: { "2b": false, "0.8b": false, quality: false },
              model_key: "2b",
            }}
            activeDownload={{
              isDownloading: true,
              modelKey: "quality",
              bytesDone: 500000000,
              bytesTotal: 16500000000,
            }}
            onPreferenceChange={vi.fn()}
          />
        );
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(api.getModelStatus).toHaveBeenCalledWith("quality");
      expect(api.getModelStatus).not.toHaveBeenCalledWith("2b");
    } finally {
      await act(async () => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });
});

describe("ModelManager LM Studio URL and API key state", () => {
  let container;
  let root;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  function lmStudioStatus(configured = true) {
    return {
      ollama_available: false,
      lmstudio_available: true,
      lmstudio_server_available: true,
      lmstudio_auth_required: false,
      lmstudio_models: ["qwen/qwen3-4b"],
      lmstudio_loaded_models: ["qwen/qwen3-4b"],
      models_ready: {},
      model_key: "2b",
      active_backend: "lmstudio",
      preference: {
        backend: "lmstudio",
        model_key: "2b",
        ollama_model: "",
        lmstudio_model: "qwen/qwen3-4b",
        lmstudio_url: "http://192.168.1.25:1234",
        lmstudio_api_key_configured: configured,
      },
    };
  }

  it("shows the cleared API token state after a URL change using the saved preference", async () => {
    localStorage.setItem("lexicon:provider-open", "lmstudio");
    api.getAiStatus
      .mockResolvedValueOnce(lmStudioStatus(true))
      .mockRejectedValueOnce(new Error("status probe failed"));
    const onPreferenceChange = vi.fn().mockResolvedValue({
      ...lmStudioStatus(false).preference,
      lmstudio_url: "http://localhost:1234",
      lmstudio_api_key_configured: false,
    });

    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          onPreferenceChange={onPreferenceChange}
        />
      );
    });

    const urlInput = container.querySelector("#lmstudio-server-url");
    expect(urlInput).not.toBeNull();
    expect(urlInput.value).toBe("http://192.168.1.25:1234");
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => button.textContent.trim() === "Clear"
      )
    ).toBe(true);

    const setInputValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    ).set;
    await act(async () => {
      setInputValue.call(urlInput, "http://localhost:1234");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const checkButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "Check"
    );
    expect(checkButton).toBeDefined();
    await act(async () => {
      checkButton.click();
    });

    expect(onPreferenceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        lmstudio_url: "http://localhost:1234",
        lmstudio_api_key: null,
      })
    );
    expect(api.getAiStatus).toHaveBeenCalledTimes(2);
    expect(container.querySelector("#lmstudio-server-url").value).toBe(
      "http://localhost:1234"
    );
    expect(container.querySelector("#lmstudio-api-key").placeholder).toBe(
      "Paste the token from Manage Tokens"
    );
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => button.textContent.trim() === "Clear"
      )
    ).toBe(false);
  });

  it("shows an inline error when the server rejects an invalid LM Studio URL", async () => {
    localStorage.setItem("lexicon:provider-open", "lmstudio");
    api.getAiStatus.mockResolvedValueOnce(lmStudioStatus(true));
    const onPreferenceChange = vi
      .fn()
      .mockRejectedValueOnce(new Error("invalid_lmstudio_url"));

    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          onPreferenceChange={onPreferenceChange}
        />
      );
    });

    const urlInput = container.querySelector("#lmstudio-server-url");
    const setInputValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    ).set;
    await act(async () => {
      setInputValue.call(urlInput, "ftp://invalid.example");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const checkButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "Check"
    );
    await act(async () => {
      checkButton.click();
    });

    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert.textContent).toMatch(/http or https/i);
    expect(api.getAiStatus).toHaveBeenCalledTimes(1);

    await act(async () => {
      setInputValue.call(urlInput, "http://localhost:1234");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("warns on non-loopback HTTP URLs without blocking save", async () => {
    localStorage.setItem("lexicon:provider-open", "lmstudio");
    api.getAiStatus.mockResolvedValue(lmStudioStatus(true));
    const onPreferenceChange = vi.fn().mockResolvedValue({
      ...lmStudioStatus(true).preference,
    });

    await act(async () => {
      root.render(
        <ModelManager
          mode="settings"
          onPreferenceChange={onPreferenceChange}
        />
      );
    });

    const warning = container.querySelector('[role="status"]');
    expect(warning).not.toBeNull();
    expect(warning.textContent).toMatch(/unencrypted HTTP/i);
    expect(warning.className).toContain("text-pale-yellow-text");
    expect(container.querySelector('[role="alert"]')).toBeNull();

    const checkButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent.trim() === "Check"
    );
    await act(async () => {
      checkButton.click();
    });
    expect(onPreferenceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        lmstudio_url: "http://192.168.1.25:1234",
      })
    );
  });

  it("hides the plaintext HTTP warning for loopback and HTTPS URLs", async () => {
    localStorage.setItem("lexicon:provider-open", "lmstudio");
    api.getAiStatus.mockResolvedValue({
      ...lmStudioStatus(true),
      preference: {
        ...lmStudioStatus(true).preference,
        lmstudio_url: "http://localhost:1234",
      },
    });

    await act(async () => {
      root.render(<ModelManager mode="settings" />);
    });

    expect(container.querySelector('[role="status"]')).toBeNull();

    const urlInput = container.querySelector("#lmstudio-server-url");
    const setInputValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    ).set;

    await act(async () => {
      setInputValue.call(urlInput, "https://192.168.1.25:1234");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector('[role="status"]')).toBeNull();

    await act(async () => {
      setInputValue.call(urlInput, "http://[::1]:1234");
      urlInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
});

describe("needsPlaintextLmStudioWarning", () => {
  it("warns only for plaintext HTTP URLs whose host is not loopback", () => {
    expect(needsPlaintextLmStudioWarning("http://192.168.1.25:1234")).toBe(true);
    expect(needsPlaintextLmStudioWarning("http://example.local:1234")).toBe(true);
    expect(needsPlaintextLmStudioWarning("http://localhost:1234")).toBe(false);
    expect(needsPlaintextLmStudioWarning("http://127.0.0.1:1234")).toBe(false);
    expect(needsPlaintextLmStudioWarning("http://[::1]:1234")).toBe(false);
    expect(needsPlaintextLmStudioWarning("https://192.168.1.25:1234")).toBe(false);
    expect(needsPlaintextLmStudioWarning("")).toBe(false);
    expect(needsPlaintextLmStudioWarning("not a url")).toBe(false);
  });
});
