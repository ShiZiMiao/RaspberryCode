// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PluginStoreAvatar } from "../src/settings/PluginStoreAvatar.js";

describe("PluginStoreAvatar", () => {
  // SVG 资源在测试环境会被内联成 data URL，因此用图形内的唯一标识断言，而不是文件名。
  it.each([
    ["documents", "documents.png"],
    ["pdf", "pdf.png"],
    ["presentations", "presentations.png"],
    ["spreadsheets", "spreadsheets.png"],
    ["android-emulator", "android-head"],
    ["ios-simulator", "ios-body"],
    ["raspberrycode-guide", "guide-cover"],
    ["browser-use", "browser-use.png"],
    // computer-use 复用 raspberrycode-cua 的图形，资源名与插件标识不同。
    ["computer-use", "raspberrycode-cua.png"],
    ["skill-creator", "skill-creator.png"],
    ["design", "design.png"],
    ["visualize", "visualize.png"],
  ])("uses bundled artwork for the official %s plugin", (name, assetMarker) => {
    const staleIcon = "https://cdn.example.com/old-document-skills.png";
    const render = (id: string) =>
      renderToStaticMarkup(
        createElement(PluginStoreAvatar, {
          item: { id, name, listing: { icon: staleIcon } },
        }),
      );

    expect(render(`${name}@raspberrycode-plugins-official`)).toContain(assetMarker);
    expect(render(`${name}@raspberrycode-plugins-official`)).not.toContain(staleIcon);
    expect(render(`${name}@personal`)).toContain(staleIcon);
  });

  it("uses the bundled creator artwork only for the official plugin, including stale listings", () => {
    const icon = "https://cdn.example.com/old-skill-creator.png";
    const render = (id: string) =>
      renderToStaticMarkup(
        createElement(PluginStoreAvatar, {
          item: { id, name: "plugin-creator", listing: { icon } },
        }),
      );
    expect(render("plugin-creator@raspberrycode-plugins-official")).toContain("plugin-creator.png");
    expect(render("plugin-creator@raspberrycode-plugins-official")).not.toContain(icon);
    expect(render("plugin-creator@personal")).toContain(icon);
  });

  it("keeps a trusted listing icon ahead of the fallback", () => {
    const html = renderToStaticMarkup(
      createElement(PluginStoreAvatar, {
        item: {
          name: "example-plugin",
          listing: { icon: "https://cdn.example.com/example.png" },
        },
        className: "size-10",
      }),
    );

    expect(html).toContain('src="https://cdn.example.com/example.png"');
    expect(html).not.toContain("lucide-blocks");
  });
});
