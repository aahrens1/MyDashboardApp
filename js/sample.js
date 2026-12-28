// Invented content for trying the app without a GitHub connection.
const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const news = (place, a, b, c) => `# ${place} news (invented sample)

## In brief

- This is an example of a short item. It would link to its source here.
- A second item shows how several short reports look together.

## ${a}

This paragraph stands in for a main story of about a hundred words. It would say what happened, give the background, explain why it matters and describe what comes next.

*Sources: Example source*

## ${b}

Another example story. Nothing in this sample is real news.

## ${c}

A third example story, normally about culture.

## Figure of the day

**42**: An invented number that shows how a figure is displayed.
`;
const paper = (t, who, src, text, rel) => `- [ ] **[${t}](https://example.com/)** (${who}, ${src})\n\t${text}\n${rel ? `\t**Relevant for ${rel}:** One sentence would explain the connection.\n` : ''}`;
export const sample = () => ({
  [`news/portugal/${day(0)}.md`]: news('Portugal', 'Sample: parliament debates an imaginary bill', 'Sample: a harbour gets new cranes', 'Sample: an old library reopens'),
  [`news/czech/${day(0)}.md`]: news('Czech', 'Sample: ministers agree on a fictional plan', 'Sample: tram lines grow longer', 'Sample: a lost score is performed'),
  [`news/portugal/${day(1)}.md`]: news('Portugal', 'Sample: yesterday’s lead story', 'Sample: a second story', 'Sample: a third story'),
  [`papers/${day(0)}.md`]: `# New papers (invented sample)\n\n## Highly relevant\n\n${paper('An Example Paper about Job Search', 'A. Author, B. Writer', 'Sample Journal', 'Two sentences would describe what the paper does. They would also give the main finding.', 'Example project')}${paper('A Second Example about Estimation', 'C. Scholar', 'arXiv', 'A short description would go here.', 'Example project')}\n## Other papers\n\n${paper('A Third Example', 'D. Person, E. Person', 'Working Paper 1', 'Description.')}\n_12 other papers were left out._\n`,
  'todo.md': '# To-dos\n\n## This week\n\n- [ ] Tick this box to try it\n- [ ] Add a to-do of your own below\n- [x] Open the dashboard\n\n## Later\n\n- [ ] Install the app on your phone\n',
  'conferences.md': `# Conference deadlines\n\n_Last checked: ${day(0)}_\n\n${[['Sample Labor Workshop', -9, -80], ['Sample Conference on Migration and a Rather Long Title', -40, -150], ['Sample Meeting', null, -200], ['Sample Congress', 20, -30]].map(([n, d, s]) =>
    `- **[${n}](https://example.com/)**\n${d === null ? '' : `\t- Deadline: ${day(d)}\n`}\t- Dates: ${day(s)} to ${day(s - 2)}\n\t- Place: Example City\n\t- Fit: An invented topic\n`).join('')}`,
  'concerts.md': `# Concerts\n\n_Last checked: ${day(0)}_\n\n${[['Sample Band', 'Prague', -12, 0], ['The Invented Orchestra with a Long Name', 'Hamburg', -30, 7], ['Another Sample', 'Prague', -45, 7]].map(([n, c, d, a]) =>
    `- **[${n}](https://example.com/)**\n\t- Date: ${day(d)}\n\t- City: ${c}\n\t- Venue: Example Hall\n\t- Added: ${day(a)}\n\t- Checked: ${day(a)}\n`).join('')}`,
  'notes/Welcome.md': '# Welcome\n\nThis is a sample note. Choose **Edit** to change it.\n\n- [ ] Boxes in notes can be ticked too\n- [[Second note]] links to another note\n',
  'notes/Examples/Second note.md': '# Second note\n\n> Notes are plain Markdown files.\n\n| Kind | Example |\n|---|---|\n| Table | Like this one |\n',
});
