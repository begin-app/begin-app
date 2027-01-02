import { useId, useState } from 'react';
import { cx } from '~/lib/cx';
import { Handwriting } from './Handwriting';
import { RisingTitle } from './RisingTitle';
import h from './home.module.css';
import s from './questions.module.css';

const QUESTIONS = [
  {
    question: 'I run a startup. What do I get?',
    answer:
      'You say who you need, see people nearby whose work fits, open that work and write to them. You talk on Begin, and you decide who joins.',
  },
  {
    question: 'I want to join a startup. How do I get found?',
    answer:
      'Add one thing you have made and the time you have each week. Startups near you see your work when it fits what they need.',
  },
  {
    question: 'What counts as work?',
    answer:
      'Anything someone can open. It can be a GitHub repository, a live site, a Figma file, a campaign, a film or the plan for an event you ran.',
  },
  {
    question: 'I do not code. Will anyone want me?',
    answer:
      'Startups also need design, marketing, writing, research, video and people who can run things. Show what you have done in any of them.',
  },
  {
    question: 'Does my startup need to be registered or funded?',
    answer:
      'No. An idea, a first version and a team with a first grant are all welcome. Tell people how far you have got.',
  },
  {
    question: 'Can I join if I have a job?',
    answer:
      'Yes. Set the hours you have each week, even if it is only two or three. Startups can look for people by time.',
  },
  {
    question: 'Can people see where I am?',
    answer:
      'They see your city and roughly how far away you are. Your exact location is never shown, and you can hide the distance.',
  },
  {
    question: 'What does it cost?',
    answer:
      'Begin is free while we are starting out, for startups and for the people who join them.',
  },
] as const;

/** Common questions, with one answer open at a time. */
export function Questions() {
  const [open, setOpen] = useState<number | null>(0);
  const id = useId();

  return (
    <section
      id="questions"
      className={cx(h.home, h.section, s.questions)}
      aria-labelledby="questions-title"
    >
      <header className={s.top}>
        <Handwriting>Before you join</Handwriting>
        <RisingTitle id="questions-title" lines={['Questions people', 'ask first.']} />
      </header>
      <div>
        {QUESTIONS.map(({ question, answer }, i) => {
          const isOpen = open === i;
          const asked = `${id}-question-${String(i)}`;
          const answered = `${id}-answer-${String(i)}`;
          return (
            <div key={question} className={cx(s.item, isOpen && s.open)}>
              <h3>
                <button
                  type="button"
                  id={asked}
                  aria-expanded={isOpen}
                  aria-controls={answered}
                  onClick={() => {
                    setOpen(isOpen ? null : i);
                  }}
                >
                  <span>{question}</span>
                  <i aria-hidden="true" />
                </button>
              </h3>
              <div id={answered} role="region" aria-labelledby={asked} className={s.answer}>
                <p>{answer}</p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
