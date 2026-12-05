# Six-axis robot model and textures

`SixAxisRobot.glb`, `SixAxis_BaseColor.webp` and `SixAxis_ORM.webp` come from the
[Open Industry Project](https://github.com/Open-Industry-Project/open-industry-project) (upstream commit `6b0dbd2`:
`public/models/SixAxisRobot.glb` and `public/models/sixaxis/`, taken from that project's production build), where
they are first-party work by Automation Standard LLC and Contributors under the MIT License (see `LICENSE.txt`).
It is a generic industrial robot, not a model of a specific manufacturer's robot.

Changes made here: the Draco mesh compression was decoded so the model loads without a decoder, and the textures
were renamed. The robot's links and joints (`src/data/sixAxisRobotRig.json`) are taken from that project's
`examples/parts/six-axis-robot/rig.json` (MIT), without its end-of-arm tooling.
