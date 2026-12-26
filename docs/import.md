# Importing a board

**Settings → Import and export** takes one file and says what it will do before it writes
anything. The file says what it is, so there is no box to pick its kind. An
import never takes a card twice: run it again and only what is new comes.

## From Trello

**Board menu → More → Print and export → Export as JSON.**

## From a GitHub project

Give `gh` the right to read projects once:

```sh
gh auth refresh -s read:project
```

Save [`github-project-export.graphql`](github-project-export.graphql) and run:

```sh
gh api graphql --paginate --slurp -F owner=<org> -F number=<number> \
  -F query=@github-project-export.graphql > project.json
```

`<org>` is the organisation that owns the project and `<number>` the number in
its address. The query names `organization`; for a project of a user, put
`user` in its place (`user(login: $owner)`).

This file brings:

- every Status option as a column, in GitHub's order, used or not;
- every other single select, such as Priority, as a select of the same name.
  A select of that name is found, or it is made. The preview shows a block
  for each such select, with a row for every option and where it lands: an
  option of the same name, without case, spaces and hyphens, is proposed,
  and you can point any option at another one, such as P0 at Urgent, rather
  than add it. A new option stands before the first option that the
  project's Done when names, or at the end when Done when names none of
  this property;
- each sub-issue under its parent, when the parent is an item of the same
  project. A board holds one level, so a sub-issue of a sub-issue comes in on
  its own, and so does one whose parent is not in the project. The preview
  says how many;
- labels, assignees, the address of each issue, and closed issues, archived,
  when the switch says so.

Iteration, number, date and text fields are named on the preview and left
behind, as are comments, linked pull requests, reviewers and milestones. It is
a one-time move; nothing stays in sync with GitHub.

### The plain way

A project with no sub-issues can use the item list:

```sh
gh project item-list <number> --owner <owner> --format json --limit 2000 > project.json
```

Add `--query "is:issue"` to leave pull requests out. This file carries no
parents, no closed state and no column nobody uses, and reads only Status,
Labels and Assignees.
