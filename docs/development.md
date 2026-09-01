# Development

Run `npm run dev` for the Vite/Electron development workflow. Before merging a change, run `npm run typecheck`, `npm test`, and `npm run build`. Keep renderer code free of direct Node APIs; add privileged filesystem or process work in the Electron main process and expose only a narrow preload API.
