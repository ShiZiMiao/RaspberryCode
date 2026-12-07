import { describe, expect, it } from "vitest";
import {
  buildSurfaces,
  classifySurface,
  findAssociatedMenu,
  findModalBlocker,
} from "../src/helper/surfaces.ts";

describe("表面/菜单模型", () => {
  it("分类标准类名与小尺寸弹窗", () => {
    expect(classifySurface({ windowId: "w", title: "Dialog", className: "#32770" })).toBe(
      "modal",
    );
    expect(classifySurface({ windowId: "w", title: "Menu", className: "#32768" })).toBe(
      "menu",
    );
    expect(
      classifySurface({ windowId: "w", title: "Tip", className: "tooltips_class32" }),
    ).toBe("tooltip");
    expect(
      classifySurface({
        windowId: "w",
        title: "",
        className: "SomeClass",
        bounds: { left: 0, top: 0, width: 200, height: 100 },
      }),
    ).toBe("popup");
    expect(
      classifySurface({
        windowId: "w",
        title: "Main",
        className: "Notepad",
        bounds: { left: 0, top: 0, width: 800, height: 600 },
      }),
    ).toBe("main");
  });

  it("构造表面列表并标记归属", () => {
    const surfaces = buildSurfaces(
      { windowId: "main", title: "Main", className: "Notepad" },
      [
        { windowId: "dlg", title: "Dialog", className: "#32770" },
        { windowId: "menu", title: "Menu", className: "#32768" },
      ],
    );

    expect(surfaces.map((surface) => surface.kind)).toEqual(["main", "modal", "menu"]);
    expect(findModalBlocker(surfaces)?.windowId).toBe("dlg");
    expect(findAssociatedMenu(surfaces)?.windowId).toBe("menu");
    expect(surfaces[1]?.ownerWindowId).toBe("main");
  });
});
