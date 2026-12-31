# Third-party notices

## Blacknest Motion UI

Source [Rkj0123/motion-ui-skill](https://github.com/Rkj0123/motion-ui-skill/tree/b4737f20b0b9a2e06867077cd1d311dc98a084a6), package 2.3.1, commit `b4737f20b0b9a2e06867077cd1d311dc98a084a6`. See the [component catalog](https://blacknest.dev/motion/) and the upstream `references/motion` guides for segmented control, number, sparkline, bottom sheet, skeleton and toast.

Copyright (c) 2026 Saurabh Chauhan
Copyright (c) 2026 Motion UI Contributors

Licensed under MIT. The unabridged [copyright and permission notice](public/MOTION-LICENSE.txt) ships alongside the application. Sources in [src/motion](src/motion) are local adaptations of the following files from that revision.

| Upstream | Adaptation |
| --- | --- |
| components/motion/segmented-control.tsx | Keyboard navigation, haptic selection and layout indicator for tabs, five-item dock, filters and timeframes |
| components/motion/animated-number.tsx | Starts at the real value and animates subsequent changes |
| components/motion/sparkline.tsx | Monotone interpolation, geometry and short drawing transition. Full chart interaction is implemented separately |
| components/motion/bottom-sheet.tsx | Drag-to-dismiss, scroll restoration and transitions adapted to a single height, native modal and Telegram back handling |
| components/motion/skeleton.tsx and skeleton.module.css | Skeleton loading and reduced-motion rendering |
| components/motion/toast.tsx and toast.module.css | Timed status feedback, swipe dismissal, wrapping and touch sizing |
| lib/spring-tokens.ts and selected lib/ease.ts exports | Motion presets and curves used by the components |

The dock uses the segmented control with a custom CSS glass surface and approved SVG masks. It avoids Blacknest's WebGL scene capture and associated UI SDK dependencies. No runtime downloads from the catalog are required.

## Runtime dependencies

The [production notices](public/DEPENDENCY-LICENSES.txt) include installed versions and licenses from the pnpm dependency graph, including React, React DOM, Motion, Lucide, Feather-derived icons, React Markdown and their dependencies. Refresh these after a frozen install with `node scripts/notices.mjs`. Inter is self-hosted from @fontsource-variable/inter under the [SIL Open Font License](public/INTER-LICENSE.txt). Build and test tool versions are recorded in the lockfile.

The [Telegram Web App SDK](https://core.telegram.org/bots/webapps#initializing-mini-apps) loads from its official URL. It is not vendored. No AI model weights are bundled. The optional hosted model and license are documented in [docs/AI.md](docs/AI.md).

The [Telegram Serverless CLI](https://www.npmjs.com/package/@tgcloud/cli) 0.3.0 and esbuild 0.28.2 are MIT-licensed development tools. The serverless runtime supplies the sdk and sdk/db imports.

The current AUVREN Prism header mark and mint AUV currency symbol come from the project repository. The additional AUV sizes preserve the symbol. No permission to redistribute those assets is implied by the open-source licenses above. The supplied design reference images are excluded.
