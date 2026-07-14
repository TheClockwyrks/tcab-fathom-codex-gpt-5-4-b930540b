import './styles.css';
import { FathomGame } from './game';

const root = document.querySelector<HTMLDivElement>('#app');

if (!root) {
  throw new Error('Missing app root');
}

const shell = document.createElement('div');
shell.className = 'shell';
const stageWrap = document.createElement('div');
stageWrap.className = 'stage-wrap';
const canvas = document.createElement('canvas');
canvas.width = 1280;
canvas.height = 720;
stageWrap.append(canvas);
shell.append(stageWrap);
root.append(shell);

const game = new FathomGame(canvas);
game.start();
