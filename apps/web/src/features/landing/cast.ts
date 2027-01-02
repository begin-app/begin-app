/** The cast (DESIGN.md §3.2). Every person on the landing page is one of these ten. */
export const CAST = {
  you: { name: 'You', role: 'Curious', can: 'I want to start something' },
  meera: { name: 'Meera', role: 'Design', can: 'sketch the screens' },
  dev: { name: 'Dev', role: 'Code', can: 'build the app' },
  sana: { name: 'Sana', role: 'Writing', can: 'write the words' },
  kabir: { name: 'Kabir', role: 'Hardware', can: 'wire the hardware' },
  isha: { name: 'Isha', role: 'Research', can: 'talk to users' },
  nisha: { name: 'Nisha', role: 'Growth', can: 'find the first users' },
  farhan: { name: 'Farhan', role: 'Finance', can: 'run the numbers' },
  ishaan: { name: 'Ishaan', role: 'Product', can: 'plan the product' },
  riya: { name: 'Riya', role: 'Video', can: 'film the demo' },
} as const;

export type Who = keyof typeof CAST;

export const EVERYONE = Object.keys(CAST) as Who[];
