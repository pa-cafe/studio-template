"""Pure timing used by both native and browser composition."""


def cue_frame(seconds, fps):
    return (round(seconds * 1000) * fps + 500) // 1000
