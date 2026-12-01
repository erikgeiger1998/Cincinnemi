/// How far each step jumps while an arrow is held down: further the longer it is held.
double scrubStep(int steps) => steps < 8 ? 10 : (steps < 20 ? 30 : 60);
