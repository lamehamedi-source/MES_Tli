# MES_Tli

A starter project using [three.js](https://threejs.org/) with [Vite](https://vite.dev/).

```bash
npm install     # install dependencies
npm run dev     # start dev server
npm run build   # production build into dist/
```

The demo is a simplified LEAP-style high-bypass turbofan built procedurally from three.js primitives (`src/engine.js`).

It starts itself when the page loads. The control panel has:

- **Start engine / Shut down**: the starter spins the core, the combustor lights at about 18 % N2, and the fan spools up behind the core; on shutdown the flame goes out and the rotors wind down.
- **Throttle**: sets spool speeds, combustor glow and turbine heat.
- **Cutaway**: slices the nacelle and core cowl open.
- **Airflow**: particles for bypass air (blue) and core air (violet), heated after the combustor into orange exhaust (`src/flow.js`).
- **Orbit camera**: slowly circles the engine.
