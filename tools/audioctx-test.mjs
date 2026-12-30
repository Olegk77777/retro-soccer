// Первый матч после перехода с таблицы загружает новый документ.
// Имитируем отдельное разрешение звука в этом документе и прерывание iOS.
import {test} from 'node:test';
import assert from 'node:assert/strict';

test('Отложенный старт Кубка, прерывание и возврат в меню',async t=>{
  const page=new EventTarget();
  const doc=Object.assign(new EventTarget(),{visibilityState:'visible',getElementById:()=>({})});
  globalThis.window=page;
  globalThis.document=doc;
  t.after(()=>{delete globalThis.window;delete globalThis.document;});
  let starts=0,kicks=0,resumes=0;
  page.AudioContext=class extends EventTarget {
    state='suspended';
    change(state){this.state=state;this.dispatchEvent(new Event('statechange'));}
    resume(){resumes++;return Promise.resolve();}
    suspend(){this.change('suspended');return Promise.resolve();}
    createBuffer(){}
    createBufferSource(){return {connect(){},start(){kicks++;}};}
  };
  const audio=await import('../src/audioctx.js');
  const ctx=audio.audioCtx();
  audio.onAudioUnlock(()=>starts++);
  audio.primeAudio();
  assert.ok(kicks>0,'Первый семпл ставится в очередь внутри нажатия');
  assert.equal(starts,0);
  await audio.forceAudio();
  assert.equal(starts,0);
  ctx.change('running');
  assert.equal(starts,1,'Поздний запуск включает микшер');
  const before=resumes;
  ctx.change('interrupted');
  assert.ok(resumes>before);
  ctx.change('running');
  assert.equal(starts,1);
  audio.denyAudio();
  const silent=resumes;
  page.dispatchEvent(new Event('touchend'));
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(resumes,silent);
  assert.equal(audio.audioLive(),null);
  audio.primeAudio();
  audio.denyAudio();
  ctx.change('running');
  assert.equal(ctx.state,'suspended','Позднее разрешение не озвучивает меню');
});
