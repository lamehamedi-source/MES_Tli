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
- **Mannequin (1.75 m)**: a wooden artist's mannequin standing beside the engine for scale (`src/mannequin.js`). The model uses the LEAP-1A's ~1.98 m fan diameter, so the two are to scale.
- **Orbit camera**: slowly circles the engine.
