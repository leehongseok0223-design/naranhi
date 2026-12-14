import test from 'node:test'
import assert from 'node:assert/strict'
import {isFolderCommand,destinations} from '../src/folderCommand.ts'

test('direct library requests from the question box',()=>{
  for(const text of ['논문 폴더 만들어서 분류해줘','논문 주제별로 폴더를 만들고 분류해 줘','이 논문을 교육 폴더에 넣어 주세요.',
    '폴더 만들어 줘','이거 분류해줘','선택한 논문을 주제별로 분류해 줘', '이 자료를 폴더별로 정리해주세요',
    'Organize the selected papers into folders.'])assert.ok(isFolderCommand(text),text)
})
test('no writes from questions, research tasks, negations or suggestions',()=>{
  for(const text of ['폴더를 어떻게 만들 수 있어?', '폴더를 만들지 말고 분류해줘','폴더로 분류하지 마세요',
    '논문을 분류한 근거를 설명해 줘','주제별 폴더를 추천해 줘','폴더 분류 예시를 보여줘','연구 결과를 분류해 줘',
    '폴더를 만들었다고 했어','논문에서 폴더를 어떻게 분류해','이 폴더에 있는 연구 결과를 요약하고 정리해 줘','폴더에 있는 논문의 한계를 정리해줘','보관함 논문 결과를 정리해 줘',
    'Please do not organize into folders','폴더와 태그를 모두 삭제해 줘','이 논문의 표본을 분류해줘'])assert.equal(isFolderCommand(text),false,text)
})
test('only report newly added folder memberships',()=>{
  const state=(...folderIDs)=>({organization:{folderIDs}})
  const edits=[{before:state('a'),after:state('a','b')},{before:state(),after:state('b')}]
  assert.deepEqual([...destinations({edits})],[['b',2]])
})
