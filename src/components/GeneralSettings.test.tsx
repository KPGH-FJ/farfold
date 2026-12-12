import { afterEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { GeneralSettings } from "./GeneralSettings";
import { STRINGS } from "../runtime/strings";
import type { ThemeMode } from "../runtime/theme";

vi.mock("../runtime/sessions", () => ({
  threads: {},
  useThreadsSnapshot: () => ({ index: [] }),
}));
afterEach(() => vi.unstubAllGlobals());

it.each(["light", "dark", "system"] as const)(
  "preserves the selected %s theme in the three actual appearance choices",
  (themeMode: ThemeMode) => {
    const save = vi.fn();
    const html = renderToStaticMarkup(
      <GeneralSettings
        themeMode={themeMode}
        themeStatus={{
          ready: true,
          saving: false,
          error: null,
          retry: vi.fn(),
        }}
        onThemeMode={save}
      />,
    );
    expect(html.match(/class="general-theme-card"/g)).toHaveLength(3);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(
      new RegExp(
        `aria-pressed="true"><span class="theme-preview" data-mode="${themeMode}"`,
      ),
    );
    expect(save).not.toHaveBeenCalled();
  },
);

it.each(["MacIntel", "Win32"])(
  "only exposes supported settings and links to the shortcut list on %s",
  async (platform) => {
    vi.stubGlobal("navigator", { platform });
    vi.resetModules();
    const { GeneralSettings } = await import("./GeneralSettings");
    const html = renderToStaticMarkup(
      <GeneralSettings
        themeMode="light"
        themeStatus={{
          ready: false,
          saving: false,
          error: null,
          retry: vi.fn(),
        }}
        onThemeMode={vi.fn()}
      />,
    );
    expect(html).not.toContain(STRINGS.general.proposal);
    expect(html).toContain("需要你时提醒");
    expect(html).toContain("工作完成时提醒");
    expect(html).toContain("提醒声音");
    expect(html).not.toContain("尚未提供");
    expect(html).toContain("暂停消息发送");
    expect(html).toContain("查看快捷键");
    expect(html).toContain("你的数据如何保存");
    expect(html.indexOf("更新与诊断")).toBeLessThan(
      html.indexOf("暂停消息发送"),
    );
    expect(html.match(/role="switch"/g)).toHaveLength(3);
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("系统通知许可尚未确认");
    expect(html).toContain("重新检查系统通知");
    expect(html).toContain("重新检查归档条件");
    expect(html).toMatch(
      /<select aria-label="通用设置目录"[^>]*>[\s\S]*?value="general-sending"/,
    );
    expect(html).toContain("自定义");
    expect(html).toContain("界面大小");
    expect(html).toContain("测试提醒");
    expect(html).not.toContain("零配置");
    expect(html).not.toContain("<kbd>");
    expect(
      html.match(/class="general-theme-card"[^>]*disabled=""/g),
    ).toHaveLength(3);
  },
);
