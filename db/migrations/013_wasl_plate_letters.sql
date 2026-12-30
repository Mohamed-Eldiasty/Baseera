-- The three letters of a Saudi plate, each kept on its own as the Wasl vehicle form asks for them (right, middle, left as
-- printed on the plate). Safe to run more than once; never drops or changes data. Numbered 013 because 010 to 012 are used
-- on other branches.
ALTER TABLE assets ADD COLUMN IF NOT EXISTS plate_letter_right  text CHECK (plate_letter_right  IS NULL OR char_length(plate_letter_right)  <= 2);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS plate_letter_middle text CHECK (plate_letter_middle IS NULL OR char_length(plate_letter_middle) <= 2);
ALTER TABLE assets ADD COLUMN IF NOT EXISTS plate_letter_left   text CHECK (plate_letter_left   IS NULL OR char_length(plate_letter_left)   <= 2);
