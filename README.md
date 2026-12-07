# Dusty Tasks

Tasks you've left undone gather dust where they sit in your notes. Tick one to blow the dust off.

![Ticking three dusty tasks blows their dust off while the tasks left undone keep theirs](docs/dusty-tasks.gif)

- **Dust builds up.** A task gets a light dusting after 14 days undone. It's dustier after 42 days and thick with dust after 84.
- **Ticking a task cleans it.** The specks drift off and its text goes back to normal.
- **A task keeps its dust when it moves.** Roll it over to today's daily note or move it to a project and it stays as dusty as it was.
- **It works where you work.** Dust shows in the editor and in reading view.

Want your notes to gather dust too? [Dusty](https://community.obsidian.md/plugins/dusty) has Dusty Tasks and [Dusty Notes](https://community.obsidian.md/plugins/dusty-notes) in one plugin, with a Spring clean of both.

## How old a task is

Dusty Tasks counts from the first of these it finds:

1. The date the task says it was made, as the Tasks plugin's `➕ 2026-03-01` or Dataview's `[created:: 2026-03-01]`.
2. When Dusty Tasks first saw it.
3. When you first install it, the day in a daily note's name like `2026-03-01` or else when the note was made.

A task is its words, so the same words in another note are the same task. Dates and priorities and recurrence and block ids aren't part of its words, so adding a due date doesn't clean it. Changing its words makes it a new task.

Ticking a recurring task cleans it, so its next one starts clean.

## Commands

- **List dusty tasks** lists every dusty task the dustiest first with its note and how many days it's waited. Choose one to open it on that line.

## Settings

- **Days before dust** is how long an undone task waits before it gets dusty, 14 by default. It gets dustier at three and six times as long.

## Development

```sh
npm test
```

The plugin is plain JavaScript with no build step. Link this folder into a vault's `.obsidian/plugins/dusty-tasks` to try it.

The GIF above is recorded with `npm run gif tasks` in [Dusty](https://github.com/rainpour/obsidian-dusty) from this folder beside it.

## License

[MPL 2.0](LICENSE.txt)
