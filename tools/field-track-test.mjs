import test from 'node:test';
import assert from 'node:assert/strict';
import { FieldTrack } from '../src/field-track.js';

test('замедление, второй ракурс и перемотка звуков контакта',()=>{
  const log=[], tape=new FieldTrack(90);
  const play=x=>log.push(x);
  tape.write(2.25,play,.3);
  tape.write(2.75,play,.8);
  tape.write(2.75,play,.65);
  tape.write(3.60,play,.1);
  tape.seek(2.30);
  for(let i=0;i<=80;i++) tape.through(2.30+i/100);
  assert.deepEqual(log,[.8,.65]);
  tape.seek(2.25);
  tape.through(2.25);
  tape.through(2.25);
  tape.through(3.0);
  assert.deepEqual(log,[.8,.65,.3,.8,.65]);
  tape.seek(4);
  tape.through(5);
  assert.equal(log.length,5);
});

test('оборот звукового буфера не возвращает старые события',()=>{
  const log=[], tape=new FieldTrack(5);
  for(let i=0;i<19;i++) tape.write(i,(n,slide)=>log.push([n,slide]),i,i%2===0);
  tape.seek(0);
  tape.through(30);
  assert.deepEqual(log,[[14,true],[15,false],[16,true],[17,false],[18,true]]);
  tape.write(34,x=>log.push(x),34);
  tape.seek(17.5);
  tape.through(37);
  assert.deepEqual(log.slice(5),[[18,true],34]);
});
