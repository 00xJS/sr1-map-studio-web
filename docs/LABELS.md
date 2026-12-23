# How the game's models are labelled

The library reads 46,579 models from the player's game. Rules name them and say how each fits with others
(`identity.ts`, `placement.ts`, `fit.ts`), from the game's own names, sizes and where the city stands them. Names
mislead (`utilitypolewire` is only wires), so the models maps are made from were also looked at.

## What was looked at (23 December 2026)

- **7,047 models** (`checked.json`): everything the map generator could pick by itself, the 2,180 models the game
  places most, every part the rules couldn't explain, and a random sample. Each was drawn alone beside a person and
  again outlined where the game has it. An agent that saw only the pictures said what it is, whether it stands alone
  and what it stands on. Where that disagreed with the rules, a second one chose between the two answers without being
  told which was whose. Where they agreed on how it stands but filed it under different kinds of thing (729), a judge
  chose the name the same way: the agent's name held for 666, and 63 were corrected (a "concrete barrier" was a yacht's
  minibar).
- **3,657 sets** (`checkedSets.json`): every building with its surroundings, prop group and structure, drawn as a map
  would place it. 946 were broken and are never given out; 222 lose the parts that were wrong.
  416 of them were looked at twice: the first drawings had left out parts that belong (a tower was named after the
  lamp beside it), so those answers were thrown away.

## How good it is

"Does it stand alone or not", checked again blind on 239 of them by agents who had seen no answers: 94% agree (163 of
164 where the agent was sure), against 81% for the rules alone. Two agents inspecting the same 256 sets gave the same
verdict on 223.

The other 39,500 models go by the rules, whose fit is right about 65% of the time on a random sample. The generator
places none of them by itself, and the AI tools say "NOT CHECKED" beside them.

## Rules for the files

They hold hashes and our own plain words, nothing from the game and nothing of where the city has things. A player's own
corrections (`labels.ts`) win: a broken set they call right is given out again, and a model they called right before it
was looked at goes by the rules they saw then (`seen` on a label tells the two kinds of "right" apart). Sets are kept by what they are made of (`setKey`), not by their ids, which can move when the
library is rebuilt. After a change to how sets are cut (`cityStudy.ts`, `links.ts`), the changed ones count as not
looked at.
