"""Reads houses.csv into plain values."""
import csv

FLOORS = ('base', 'f1', 'f2', 'f3', 'f4')
TEXT = 'house_id address_now address_1854 block_lot bin built altered style twin_of neighbour_left neighbour_right basement roof front_material front_shade base_material trim_material door_front door_surround ' \
       'door_transom door_leaf entry stoop_side stoop_rail cornice cornice_dentils cornice_simplified window_frames fence chimney_side row_with balcony_kind pictures rights not_built sill_bands shutter_fit rain_pipe'.split()
NUMBER = 'target_year width height_cornice storeys bays base_height door_bay door_x door_width door_sill door_head door_recess door_surround_width door_surround_x door_surround_top door_cap_left door_cap_right door_block_height cap_projection canopy_bottom canopy_top stoop_steps stoop_top ' \
         'stoop_riser stoop_width stoop_x cornice_bottom cornice_projection cornice_brackets chimneys band_bottom band_top balcony_left balcony_right balcony_floor balcony_top facing_deg roof_height_city bow_start bow_end bow_out'.split()
for _f in FLOORS:
    TEXT += [_f + s for s in ('_win_type', '_head_shape', '_panes', '_transom_panes', '_win_original', '_lintel', '_sill_type', '_shutters', '_closed', '_ironwork')]
    NUMBER += [_f + s for s in ('_sill', '_head', '_win_width', '_lintel_top', '_lintel_width', '_sill_height', '_sill_width', '_panel')]
LISTS = [_f + s for _f in FLOORS for s in ('_win_x', '_lintel_tops', '_lintel_widths')] + ['cornice_bracket_x']


def rows(path):
    for r in csv.DictReader(open(path, encoding='utf-8')):
        yield r


def values(r):
    """Text stays text; numbers become numbers. Text where a number belongs raises ValueError."""
    h = {}
    for f, v in r.items():
        if v in ('', None):
            continue
        if f in LISTS:
            h[f] = [float(x) for x in v.split(';')]
        elif f in NUMBER and v != 'none':
            h[f] = float(v)
        else:
            h[f] = v
    return h
