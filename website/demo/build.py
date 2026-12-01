import json, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from xml.sax.saxutils import escape
ROOT = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(ROOT, 'media')
shutil.rmtree(OUT, ignore_errors=True)
films = json.load(open(os.path.join(ROOT, 'titles.json')))
jobs = []

def video(image, target, minutes):
    jobs.append(['ffmpeg', '-v', 'error', '-y', '-loop', '1', '-framerate', '1', '-i', image, '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
                 '-t', str(minutes * 60), '-vf', 'scale=1280:720,hue=h=t/12', '-r', '1', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '10',
                 '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', '-shortest', target])

def nfo(kind, title, year, plot, genres, rating):
    tags = ''.join(f'<genre>{escape(g)}</genre>' for g in genres)
    return f'<{kind}><title>{escape(title)}</title><year>{year}</year><plot>{escape(plot)}</plot>{tags}<rating>{rating}</rating></{kind}>'

episodes = {
 'The Lamplighters': [('The First Flame', 'A new apprentice joins the guild on the night the oldest lamp goes out.', 52),
                      ('Oil and Rumour', 'Whispers travel faster than fire along the east wards.', 49),
                      ('The Long Night', 'A blackout tests every promise the guild ever made.', 55)],
 'Kestrel Bay': [('Low Water', 'A boat comes in without its captain.', 47),
                 ('The Net', 'Every alibi in town has the same gap.', 44),
                 ('Tide Tables', 'The detective learns what the sea keeps and what it returns.', 50)],
}

for title, year, kind, genres, rating, minutes, plot, *_ in films:
    if kind == 'movie':
        folder = os.path.join(OUT, 'movies', f'{title} ({year})')
        os.makedirs(folder)
        art = os.path.join(ROOT, 'art', 'movies', f'{title} ({year})')
        shutil.copy(os.path.join(art, 'poster.jpg'), folder)
        shutil.copy(os.path.join(art, 'fanart.jpg'), folder)
        open(os.path.join(folder, 'movie.nfo'), 'w').write(nfo('movie', title, year, plot, genres, rating))
        video(os.path.join(art, 'fanart.jpg'), os.path.join(folder, f'{title} ({year}).mp4'), minutes)
    else:
        show = os.path.join(OUT, 'tv', title)
        season = os.path.join(show, 'Season 1')
        os.makedirs(season)
        art = os.path.join(ROOT, 'art', 'tv', title)
        shutil.copy(os.path.join(art, 'poster.jpg'), show)
        shutil.copy(os.path.join(art, 'fanart.jpg'), show)
        open(os.path.join(show, 'tvshow.nfo'), 'w').write(nfo('tvshow', title, year, plot, genres, rating))
        for number, (name, summary, length) in enumerate(episodes[title], 1):
            stem = f'{title} S01E{number:02d}'
            open(os.path.join(season, stem + '.nfo'), 'w').write(nfo('episodedetails', name, year, summary, [], rating))
            video(os.path.join(art, 'fanart.jpg'), os.path.join(season, stem + '.mp4'), length)

# Subtitles for the film shown in the player.
srt = []
lines = [("You said the crossing takes forty minutes.", "It does. On a calm night."), ("Then why are we already", "past the lighthouse?"),
         ("Keep your voice down.", "Everyone on this deck is listening."), ("Whatever is in that case,", "it was never meant to reach the harbour.")]
for i, (a, b) in enumerate(lines):
    start = 20 + i * 14
    fmt = lambda s: f'00:{s // 60:02d}:{s % 60:02d},000'
    srt.append(f'{i + 1}\n{fmt(start)} --> {fmt(start + 9)}\n{a}\n{b}\n')
folder = os.path.join(OUT, 'movies', 'Midnight Ferry (2023)')
open(os.path.join(folder, 'Midnight Ferry (2023).en.srt'), 'w').write('\n'.join(srt))

with ThreadPoolExecutor(4) as pool:
    for code in pool.map(lambda cmd: subprocess.run(cmd).returncode, jobs):
        if code: sys.exit('ffmpeg failed')
print('built', len(jobs), 'videos')
