from backend.scripture import explicit_references, citations_supported

def test_two_references():
    refs = explicit_references('يوحنا 11:25-26 ولوقا 23:43')
    assert [(r['book'],r['chapter'],r['start'],r['end']) for r in refs] == [('JHN',11,25,26),('LUK',23,43,43)]

def test_citation_validation():
    sources = [{'reference':'يوحنا 11:25–26'}, {'reference':'لوقا 23:43'}]
    assert citations_supported('يوحنا 11:25-26 ولوقا 23:43', sources)
    assert citations_supported('John 11:25', sources)
    assert not citations_supported('يوحنا 11:27', sources)
    assert not citations_supported('متى 11:25', sources)
    assert not citations_supported('https://example.com', sources)
    assert not citations_supported('23:44', sources)

import pytest
from unittest.mock import AsyncMock, patch
from backend import app as module

@pytest.mark.asyncio
async def test_original_song_retrieves_redemption_and_spirit():
    sources = [{'reference':'افسس 1:7','url':'https://ebible.org/eng-web/EPH01.htm','text':'redemption through his blood'}, {'reference':'رومية 8:26','url':'https://ebible.org/eng-web/ROM08.htm','text':'The Spirit helps our weaknesses'}]
    with patch.object(module,'passage',new=AsyncMock(side_effect=sources)) as retrieve, patch.object(module,'generate',new=AsyncMock(side_effect=['كلمات اصلية [G] يا رب قويني [Em] وانت معي [C] خوفي بهديه [D] بين ايديك', '{"supported":true}'])) as generate:
        answer = await module.grounded('اعملي ترنيمة G Em C D عن فداء يسوع والروح القدس')
        assert retrieve.call_count == 2
        assert retrieve.call_args_list[0].args[0]['book'] == 'EPH'
        assert retrieve.call_args_list[1].args[0]['book'] == 'ROM'
        assert generate.call_count == 2
        assert 'ORIGINAL' in generate.call_args_list[0].kwargs['instruction']
        assert '[G]' in answer and '[D]' in answer
        assert all(source['url'] in answer for source in sources)

def test_verifier_json_format_and_types():
    assert module.parse_verification('{"supported":true}') is True
    fence = chr(96)*3
    assert module.parse_verification(fence+'json'+chr(10)+'{"supported":false}'+chr(10)+fence) is False
    for value in ['{"supported":"true"}', '[]', 'bad', '{"supported":1}']:
        with pytest.raises(ValueError):
            module.parse_verification(value)

@pytest.mark.asyncio
async def test_transient_verifier_failure_retries_without_skipping_check():
    source = {'reference':'يوحنا 3:16','url':'https://ebible.org/eng-web/JHN03.htm','text':'For God so loved the world'}
    with patch.object(module,'passage',new=AsyncMock(return_value=source)), patch.object(module,'generate',new=AsyncMock(side_effect=['شرح بحسب النص', module.FALLBACK, '{"supported":true}'])) as generate:
        answer = await module.grounded('اشرح يوحنا 3:16')
        assert generate.call_count == 3
        assert source['url'] in answer

@pytest.mark.asyncio
async def test_negative_verifier_never_retries_to_get_approval():
    source = {'reference':'يوحنا 3:16','url':'https://ebible.org/eng-web/JHN03.htm','text':'For God so loved the world'}
    with patch.object(module,'passage',new=AsyncMock(return_value=source)), patch.object(module,'generate',new=AsyncMock(side_effect=['شرح', '{"supported":false}'])) as generate:
        answer = await module.grounded('اشرح يوحنا 3:16')
        assert generate.call_count == 2
        assert source['url'] not in answer

@pytest.mark.asyncio
async def test_generation_recovers_from_one_read_timeout(monkeypatch):
    import httpx
    monkeypatch.setenv('LLM_PROVIDER','openai-compatible')
    monkeypatch.setenv('LLM_BASE_URL','https://example.invalid/v1')
    response=httpx.Response(200,json={'choices':[{'message':{'content':'اهلا فيك'}}]},request=httpx.Request('POST','https://example.invalid'))
    with patch.object(httpx.AsyncClient,'post',new=AsyncMock(side_effect=[httpx.ReadTimeout('test'),response])) as post:
        assert await module.generate('hello') == 'اهلا فيك'
        assert post.call_count == 2

@pytest.mark.parametrize('question',['مين المسؤول عنا','مين المسؤولة عنا','مين مسؤول الشبيبة','مين المسوولة عن BELONG'])
def test_approved_leadership_reply(question):
    assert module.curated(question) == 'طبعا الاخت فيفيان فيفو القمر 🌙❤️'

@pytest.mark.asyncio
async def test_arabic_scripture_separate_from_generated_explanation():
    source = {'reference':'يوحنا 3:16','url':'https://ebible.org/arbnav/JHN03.htm','text':'16 نص عربي موثق للاختبار','edition':'arbnav'}
    with patch.object(module,'passage',new=AsyncMock(return_value=source)), patch.object(module,'generate',new=AsyncMock(side_effect=['شرح انجيلي مولد', '{"supported":true}'])):
        answer = await module.grounded('اشرح يوحنا 3:16')
        assert source['text'] in answer
        assert 'شرح مولد بمنظور انجيلي:' in answer
        assert 'CC BY-SA 4.0' in answer
        assert 'Biblica' in answer
        assert source['url'] in answer

@pytest.mark.asyncio
async def test_fast_chat_keeps_grounded_model_separate(monkeypatch):
    import httpx
    monkeypatch.setenv('LLM_PROVIDER','cloudflare')
    monkeypatch.setenv('CF_ACCOUNT_ID','a'*32)
    monkeypatch.setenv('LLM_MODEL','@cf/qwen/qwen3.8-27b')
    monkeypatch.setenv('LLM_CHAT_MODEL','@cf/google/gemma-4-26b-a4b-it')
    response=httpx.Response(200,json={'choices':[{'message':{'content':'اهلا فيك'}}]},request=httpx.Request('POST','https://example.invalid'))
    with patch.object(httpx.AsyncClient,'post',new=AsyncMock(return_value=response)) as post:
        await module.generate('كيفك')
        payload=post.call_args.kwargs['json']
        assert payload['model']=='@cf/google/gemma-4-26b-a4b-it'
        assert payload['chat_template_kwargs']['enable_thinking'] is False
        assert 'reasoning_effort' not in payload
        await module.generate('سؤال كتابي',instruction='verified sources')
        payload=post.call_args.kwargs['json']
        assert payload['model']=='@cf/qwen/qwen3.8-27b'
        assert payload['reasoning_effort']=='low'

@pytest.mark.asyncio
async def test_verifier_and_planner_enforce_structured_output(monkeypatch):
    import httpx
    monkeypatch.setenv('LLM_PROVIDER','cloudflare')
    monkeypatch.setenv('CF_ACCOUNT_ID','a'*32)
    monkeypatch.setenv('LLM_ROUTER_MODEL','@cf/google/gemma-4-26b-a4b-it')
    response=httpx.Response(200,json={'choices':[{'message':{'content':'{"supported":true}'}}]},request=httpx.Request('POST','https://example.invalid'))
    with patch.object(httpx.AsyncClient,'post',new=AsyncMock(return_value=response)) as post:
        await module.generate('test',instruction='You are a source verifier. test')
        payload=post.call_args.kwargs['json']
        assert payload['model']=='@cf/google/gemma-4-26b-a4b-it'
        assert payload['response_format']['json_schema']['strict'] is True
        assert payload['response_format']['json_schema']['schema']['properties']['supported']['type']=='boolean'
        await module.generate('test',instruction='Select up to 2 directly relevant Bible passages for test')
        payload=post.call_args.kwargs['json']
        assert payload['response_format']['json_schema']['schema']['maxItems']==2

@pytest.mark.asyncio
async def test_jesus_divinity_is_explicit_and_requires_all_sources():
    sources=[{'reference':'يوحنا 1:1','url':'https://ebible.org/eng-web/JHN01.htm','text':'the Word was God'}, {'reference':'يوحنا 1:14','url':'https://ebible.org/eng-web/JHN01.htm','text':'the Word became flesh, from the Father'}, {'reference':'يوحنا 20:28','url':'https://ebible.org/eng-web/JHN20.htm','text':'My Lord and my God'}]
    with patch.object(module,'passage',new=AsyncMock(side_effect=sources)), patch.object(module,'generate',new=AsyncMock(return_value='{"supported":true}')) as generate:
        answer=await module.grounded('يسوع هو الله؟')
        assert 'يسوع هو الله الحي' in answer
        assert 'ليس هو الآب نفسه' in answer
        assert generate.call_count==1
        assert all(source['url'] in answer for source in sources)
    with patch.object(module,'passage',new=AsyncMock(side_effect=[sources[0],None,sources[2]])), patch.object(module,'generate',new=AsyncMock()) as generate:
        answer=await module.grounded('يسوع هو الله الحي؟')
        assert 'ما قدرت اتحقق' in answer
        generate.assert_not_awaited()
