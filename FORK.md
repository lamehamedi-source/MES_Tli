# About this fork

This branch is an independent copy of the
[Open Industry Project](https://github.com/Open-Industry-Project/open-industry-project),
taken from upstream commit
[`6b0dbd2`](https://github.com/Open-Industry-Project/open-industry-project/commit/6b0dbd2c51668c6ec306b0a80d3cb27bee09339b)
on its `main` branch. Upstream history is not included: the branch starts from a single
snapshot commit, so it shares no history with the other branches of this repository.

The Open Industry Project is released under the MIT License
(© 2024-present Automation Standard LLC and Contributors). [`LICENSE`](LICENSE) and
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) are kept unchanged and must stay with
the code.

## Pulling in upstream changes

```bash
git remote add upstream https://github.com/Open-Industry-Project/open-industry-project.git
git fetch upstream main
git checkout open-industry-project
git merge --allow-unrelated-histories upstream/main   # first time only; resolve conflicts
```

After the first merge, later updates are a normal `git fetch upstream main` and
`git merge upstream/main`.
