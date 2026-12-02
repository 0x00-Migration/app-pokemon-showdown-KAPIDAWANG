import { pokedex } from './pokedex.js'

// 属性中文名与配色（参考 pokemon-showdown 的属性分类）
const TYPE_INFO = {
  Normal:  { cn: '一般',   color: '#a8a878' },
  Fire:    { cn: '火',     color: '#f08030' },
  Water:   { cn: '水',     color: '#6890f0' },
  Electric:{ cn: '电',     color: '#f8d030' },
  Grass:   { cn: '草',     color: '#78c850' },
  Ice:     { cn: '冰',     color: '#98d8d8' },
  Fighting:{ cn: '格斗',   color: '#c03028' },
  Poison:  { cn: '毒',     color: '#a040a0' },
  Ground:  { cn: '地面',   color: '#e0c068' },
  Flying:  { cn: '飞行',   color: '#a890f0' },
  Psychic: { cn: '超能',   color: '#f85888' },
  Bug:     { cn: '虫',     color: '#a8b820' },
  Rock:    { cn: '岩石',   color: '#b8a038' },
  Ghost:   { cn: '幽灵',   color: '#705898' },
  Dragon:  { cn: '龙',     color: '#7038f8' },
  Dark:    { cn: '恶',     color: '#705848' },
  Steel:   { cn: '钢',     color: '#b8b8d0' },
  Fairy:   { cn: '妖精',   color: '#ee99ac' },
}

const input = document.querySelector('#search')
const typeSelect = document.querySelector('#type')
const result = document.querySelector('#result')
const count = document.querySelector('#count')

// 初始化属性下拉框
const allTypes = [...new Set(pokedex.flatMap(p => p.types))].sort()
for (const type of allTypes) {
  const option = document.createElement('option')
  option.value = type
  option.textContent = `${TYPE_INFO[type]?.cn ?? type} / ${type}`
  typeSelect.appendChild(option)
}

function tagHtml(type) {
  const info = TYPE_INFO[type] ?? { cn: type, color: '#888' }
  return `<span class="tag" style="background:${info.color}">${info.cn}</span>`
}

function render() {
  const q = input.value.trim().toLowerCase()
  const type = typeSelect.value

  const found = pokedex.filter(p => {
    const matchText = !q ||
      p.name.toLowerCase().includes(q) ||
      p.cn.includes(q) ||
      String(p.id) === q
    const matchType = !type || p.types.includes(type)
    return matchText && matchType
  })

  count.textContent = `共 ${found.length} / ${pokedex.length} 只`

  if (found.length === 0) {
    result.innerHTML = '<div class="empty">没有找到匹配的宝可梦</div>'
    return
  }

  result.innerHTML = found.map(p => `
    <div class="card">
      <div class="no">#${String(p.id).padStart(4, '0')}</div>
      <div class="name">${p.name} <span class="cn">${p.cn}</span></div>
      <div class="tags">${p.types.map(tagHtml).join('')}</div>
    </div>
  `).join('')
}

input.addEventListener('input', render)
typeSelect.addEventListener('change', render)
render()
