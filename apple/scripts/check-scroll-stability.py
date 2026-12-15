#!/usr/bin/env python3
"""Measure visible-row movement during real touch scrolling in the installed Debug app."""
import argparse
import json
from pathlib import Path
import statistics
import subprocess
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--fixed', action='store_true')
parser.add_argument('--fast', action='store_true')
parser.add_argument('--inline', action='store_true')
parser.add_argument('--continue', dest='resume', action='store_true', help='Continue the currently open fixture to reach older pages.')
parser.add_argument('--paging', action='store_true', help='Start near the older-page boundary.')
parser.add_argument('--agent-device', required=True, help='Device-panel command for this simulator.')
parser.add_argument('--udid', required=True, help='Simulator ID for reading its fixture trace.')
parser.add_argument('--gestures', type=int, default=1)
parser.add_argument('--output', type=Path, required=True)
args = parser.parse_args()
args.output.parent.mkdir(parents=True, exist_ok=True)
cli = args.agent_device
container = Path(subprocess.check_output(['xcrun', 'simctl', 'get_app_container', args.udid, 'xyz.planetaryescape.Botroom', 'data'], text=True).strip())
trace = container / 'tmp/botroom-scroll-stability.json'
command = [cli, 'open', 'xyz.planetaryescape.Botroom', '--relaunch',
           '--launch-console', str(args.output) + '.console.log',
           '--launch-args', '--conversation-scroll-stability']
if args.paging:
    command += ['--launch-args', '--scroll-stability-near-earlier']
if args.inline:
    command += ['--launch-args', '--scroll-benchmark-inline']
if args.fixed:
    command += ['--launch-args', '--scroll-stability-fixed-rows']
subprocess.run([cli, 'open', 'xyz.planetaryescape.Botroom'] if args.resume else command, check=True, timeout=45)
time.sleep(1)
reports = []
for step in range(args.gestures):
    trace.unlink(missing_ok=True)
    gesture = ['gesture', 'fling', 'down', '200', '180', '480'] if args.fast else ['gesture', 'pan', '200', '180', '0', '480', '3000']
    subprocess.run([cli] + gesture, check=True, timeout=30)
    deadline = time.monotonic() + 20
    while not trace.exists():
        if time.monotonic() >= deadline:
            raise RuntimeError('No completed real-drag trace.')
        time.sleep(.1)
    data = json.loads(trace.read_text())
    assert data['fixedRows'] == args.fixed
    samples = data['samples']
    pairs = []
    idle = []
    continuity_gaps = []
    for before, after in zip(samples, samples[1:]):
        shared = before['rows'].keys() & after['rows'].keys()
        if not shared:
            if before['rows'] and after['rows']:
                continuity_gaps.append({'time': after['time'], 'updates': after['updates'],
                                        'offsetDelta': after['offset'] - before['offset']})
            continue
        if before['dragging'] and after['dragging'] and not (before['decelerating'] or after['decelerating']):
            finger = after['finger'] - before['finger']
            residuals = [(after['rows'][row]['y'] - before['rows'][row]['y']) - finger for row in shared]
            pairs.append({'time': after['time'], 'residual': statistics.median(residuals),
                          'maxRowResidual': max(map(abs, residuals)), 'fingerDelta': finger,
                          'offsetDelta': after['offset'] - before['offset'],
                          'contentHeightDelta': after['contentHeight'] - before['contentHeight'],
                          'newConfigurations': after['configurations'] - before['configurations'],
                          'updates': after['updates']})
        elif not any([before['dragging'], after['dragging'], before['decelerating'], after['decelerating']]):
            idle.append({'time': after['time'], 'residual': statistics.median(after['rows'][row]['y'] - before['rows'][row]['y'] for row in shared),
                         'offsetDelta': after['offset'] - before['offset'], 'heightDelta': after['contentHeight'] - before['contentHeight']})
    summary = {'step': step, 'fixedRows': args.fixed, 'samples': len(samples), 'draggingPairs': len(pairs),
               'deceleratingSamples': sum(s['decelerating'] for s in samples),
               'travel': max((s['offset'] for s in samples), default=0) - min((s['offset'] for s in samples), default=0),
               'configurations': max((s['configurations'] for s in samples), default=0),
               'updates': max((s['updates'] for s in samples), default=0),
               'corrections': len(data['corrections']),
               'continuityGaps': continuity_gaps,
               'maximumResidual': max((abs(p['residual']) for p in pairs), default=0),
               'maximumIdleResidual': max((abs(p['residual']) for p in idle), default=0),
               'maximumRowResidual': max((p['maxRowResidual'] for p in pairs), default=0),
               'worst': sorted(pairs, key=lambda p: abs(p['residual']), reverse=True)[:8],
               'worstIdle': sorted(idle, key=lambda p: abs(p['residual']), reverse=True)[:8]}
    reports.append({'summary': summary, 'trace': data})
    args.output.write_text(json.dumps(reports, indent=2) + '\n')
    print(json.dumps({k: v for k, v in summary.items() if k not in ['worst', 'worstIdle']}), flush=True)
    assert len(samples) >= 20 and len(pairs) >= 4 and summary['travel'] >= 200, 'Gesture did not exercise enough scrolling.'
    assert not continuity_gaps, 'Every visible row disappeared between consecutive samples.'
    assert summary['maximumResidual'] <= 1, 'A visible row moved independently of the finger by more than one point.'
    assert summary['maximumRowResidual'] <= 1, 'A visible row moved independently of the finger by more than one point.'
    assert summary['maximumIdleResidual'] <= 1, 'A visible row moved after scrolling stopped.'
assert sum(r['summary']['configurations'] for r in reports) > 0, 'No new cells entered the viewport.'
