import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseLogin, courseReturnPath, lessonPosition, studyHref } from '../lib/course-routing.ts';
import { parseVideo, progressPercent, videoLink } from '../lib/learning-types.ts';
import { trustedOrigin, validateAuth } from '../lib/auth-validation.ts';
import { validateProfile } from '../lib/profile-validation.ts';
import { validRecoveryToken, validateNewPassword } from '../lib/recovery-validation.ts';
import sharp from 'sharp';
import { avatarLimit, encodeAvatar } from '../lib/avatar.ts';
import { readUploadForm } from '../lib/upload-form.ts';

test('multipart uploads respect the actual body limit without a Content-Length header', async () => {
  const body = new FormData();
  body.set('file', new File(['Useful attachment'], 'guide.txt', { type: 'text/plain' }));
  const request = new Request('https://courses.example/upload', { method: 'POST', body });
  const contentType = request.headers.get('Content-Type')!;
  const bytes = (await request.clone().arrayBuffer()).byteLength;
  assert.equal(request.headers.get('content-length'), null);
  assert.deepEqual(await readUploadForm(request.clone(), contentType, bytes - 1), { error: 'size' });
  const result = await readUploadForm(request, contentType, bytes);
  const file = result.form?.get('file');
  assert.ok(file instanceof File);
  assert.equal(file.name, 'guide.txt');
  assert.equal(await file.text(), 'Useful attachment');
});

test('profile photos are decoded, reduced to WebP and rejected on invalid format or size', async () => {
  const png = await sharp({ create: { width: 528, height: 480, channels: 3, background: '#5737b8' } })
    .png().toBuffer();
  const webp = await encodeAvatar(png, 'image/png');
  assert.ok(webp);
  const metadata = await sharp(webp).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 384);
  assert.equal(metadata.height, 384);
  assert.equal(metadata.exif, undefined);
  assert.equal(await encodeAvatar(png, 'image/jpeg'), null);
  assert.equal(await encodeAvatar(Buffer.from('<svg></svg>'), 'image/png'), null);
  assert.equal(await encodeAvatar(png.subarray(0, 8), 'image/png'), null);
  assert.equal(await encodeAvatar(Buffer.alloc(avatarLimit + 1), 'image/png'), null);
});
test('registration normalizes email and name, never accepts role fields', () => {
  const result=validateAuth('signup',{email:' Student@Example.COM ',name:'  Студент  ',password:'a'.repeat(12),is_admin:true});
  assert.deepEqual(result,{email:'student@example.com',name:'Студент',password:'a'.repeat(12),errors:{}});
});
test('invalid and missing fields fail without throwing', () => {
  for(const body of [{},{email:12,password:[],name:null},{email:'a@b',password:'short',name:'x'}]) {
    assert.deepEqual(Object.keys(validateAuth('signup',body).errors).sort(),['email','name','password']);
  }
});
test('password boundaries are inclusive and whitespace is preserved',()=>{
  for(const length of [12,128]) assert.equal(validateAuth('login',{email:'a@b.com',password:' '.repeat(length)}).errors.password,undefined);
  for(const length of [11,129]) assert.ok(validateAuth('login',{email:'a@b.com',password:'a'.repeat(length)}).errors.password);
});
test('resend does not require name/password; signup checks long names',()=>{
  assert.deepEqual(validateAuth('resend',{email:'a@b.com'}).errors,{});
  assert.ok(validateAuth('signup',{email:'a@b.com',name:'a'.repeat(81),password:'a'.repeat(12)}).errors.name);
});
test('mutations reject missing, foreign, deceptive and malformed origins',()=>{
  for(const origin of [null,'null','https://evil.com','https://courses.example.evil.com','http://courses.example']) assert.equal(trustedOrigin(origin,'https://courses.example'),false);
  assert.equal(trustedOrigin('https://courses.example','https://courses.example/path'),true);
  assert.equal(trustedOrigin('http://localhost:3000','http://localhost:3000'),true);
  assert.equal(trustedOrigin('http://localhost:3001','http://localhost:3000'),false);
  assert.equal(trustedOrigin('https://courses.example','not-a-url'),false);
});

test('profile edits normalize names and reject malformed input or role injection',()=>{
  assert.deepEqual(validateProfile({ name: '  Новое имя  ' }), { name: 'Новое имя', error: null });
  for (const body of [null, [], 'name', {}, {name: 12}, {name:' '}, {name:'x'}, {name:'x'.repeat(81)},
    {name:'Студент',is_admin:true}, {name:'Студент',id:'someone-else'}, {name:'Студент',blocked:false}]) {
    assert.ok(validateProfile(body).error);
  }
  for (const length of [2,80]) assert.equal(validateProfile({name:'x'.repeat(length)}).error,null);
});

test('recovery requests validate email without requiring a password',()=>{
  assert.deepEqual(validateAuth('recover',{email:' Student@Example.COM '}).errors,{});
  assert.equal(validateAuth('recover',{email:' Student@Example.COM '}).email,'student@example.com');
  assert.ok(validateAuth('recover',{email:'bad'}).errors.email);
});

test('password reset rejects mismatches, malformed input, extra fields and preserves spaces',()=>{
  for(const value of [null,[],{}, {password:'short',confirmation:'short'}, {password:'a'.repeat(12),confirmation:'b'.repeat(12)}, {password:'a'.repeat(129),confirmation:'a'.repeat(129)}, {password:'a'.repeat(12),confirmation:'a'.repeat(12),is_admin:true}]) assert.ok(validateNewPassword(value));
  assert.equal(validateNewPassword({password:' '.repeat(12),confirmation:' '.repeat(12)}),null);
});

test('recovery tickets reject missing, oversized and unsafe URL values',()=>{
  for(const value of [null,undefined,'','a'.repeat(19),'a'.repeat(257),'<script>alert(1)</script>','a'.repeat(20)+'\n']) assert.equal(validRecoveryToken(value),false);
  assert.equal(validRecoveryToken('ab'.repeat(32)),true);
});
test('course return paths allow only local catalog and learning pages', () => {
  assert.equal(courseReturnPath('/courses/python'), '/courses/python');
  assert.equal(courseReturnPath('/learn/python'), '/learn/python');
  assert.equal(courseReturnPath('/learn/python?lesson=1'), '/learn/python?lesson=1');
  assert.equal(courseReturnPath('/learn/python?lesson=100'), '/learn/python?lesson=100');
  for (const value of [
    '//other.example/courses/python', '/courses/../account', '/courses/%2fexternal',
    '/courses/python?lesson=1', '/studio/python', '/learn/python?lesson=0', '/learn/python?lesson=01',
    '/learn/python?lesson=101', '/learn/python?lesson=2&lesson=3', '/learn/python?lesson=2#extra',
    '/learn/python?lesson=2&next=https://other.example', '/learn/python?lesson=%32', '/learn/python?lesson=2\n',
  ]) {
    assert.equal(courseReturnPath(value), null);
  }
  const lesson = studyHref('python', lessonPosition('2'));
  assert.equal(lesson, '/learn/python?lesson=2');
  assert.equal(new URL(courseLogin(lesson), 'https://bmb.example').searchParams.get('next'), lesson);
});

test('video embeds use fixed providers and partial progress never rounds to 100%', () => {
  assert.equal(parseVideo('https://youtu.be/abcdefghijk'), 'youtube:abcdefghijk');
  assert.equal(parseVideo('https://vimeo.com/123456'), 'vimeo:123456');
  assert.equal(parseVideo('https://youtube.com.evil.example/watch?v=abcdefghijk'), null);
  assert.equal(parseVideo('http://youtu.be/abcdefghijk'), null);
  assert.equal(videoLink('youtube:abcdefghijk', true), 'https://www.youtube-nocookie.com/embed/abcdefghijk');
  assert.equal(videoLink('javascript:alert(1)', true), '');
  assert.equal(progressPercent(500, 501), 99);
  assert.equal(progressPercent(501, 501), 100);
});
