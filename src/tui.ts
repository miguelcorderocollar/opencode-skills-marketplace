import { Plugin } from "@opencode/plugin/tui"
import { defaultPaths } from "./core/paths.ts"
import { createMenu } from "./menu.ts"
import type { Ui } from "./menu.ts"

export default Plugin.define({
  id: "skills-marketplace.tui",
  setup(context) {
    const paths = defaultPaths()
    const ui = context.ui as unknown as Ui
    const refresh = () => {
      try {
        const location = context.location ?? context.data.location.default()
        context.data.location.skill.invalidate(location)
        void context.data.location.skill.sync(location)
      } catch {}
    }
    const menu = createMenu(ui, paths, () => setTimeout(refresh, 2_500))

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "skills-marketplace.open",
          title: "Skills marketplace",
          group: "Skills",
          palette: true,
          slash: { name: "marketplace", aliases: ["skills"] },
          run: () => {
            void menu.open().catch((error: unknown) =>
              ui.toast.show({ message: error instanceof Error ? error.message : String(error), variant: "error" }),
            )
          },
        },
        {
          id: "skills-marketplace.update",
          title: "Update skill marketplaces",
          group: "Skills",
          palette: true,
          run: () => void menu.update(),
        },
      ],
    }))
  },
})
