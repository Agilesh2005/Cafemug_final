export const menu = [
 ['Cheese pizza','Pizza','one.jpg','Small',1,'Medium',1,'Large',1],
 ['Steamed momos','Snacks','three.jpg','Veg mix',1,'Paneer',1,'Chicken',1],
 ['Cappuccino','Drinks','two.jpg','Classic',1],
 ['French fries','Snacks','four.png','Classic',1,'Peri peri',1],
 ['Chicken wings','Snacks','five.png','3 pieces',1,'6 pieces',1],
 ['Thickshake','Drinks','six.png','Chocolate',1,'Vanilla',1,'Oreo',1],
 ['Sizzling brownie','Desserts','seven.png','Classic',1],
 ['Choco banana sandwich','Snacks','eight.png','Wheat bread',1],
 ['Paneer pizza','Pizza','one.jpg','Small',1,'Medium',1,'Large',1],
 ['BBQ chicken pizza','Pizza','one.jpg','Small',1,'Medium',1,'Large',1],
 ['Fried momos','Snacks','three.jpg','Veg mix',1,'Corn cheese',1,'Chicken',1],
 ['Chicken strips','Snacks','five.png','3 pieces',1,'6 pieces',1]
].flatMap(([name,category,image,...variants],id)=>{
 const options=[]
 for(let i=0;i<variants.length;i+=2) options.push({sku:id+'-'+i,label:variants[i],price:variants[i+1]})
 return {name,category,image,options}
})
export const steps=['Placed','Preparing','Ready for pickup','Out for delivery','Delivered']
export const minimum=0
