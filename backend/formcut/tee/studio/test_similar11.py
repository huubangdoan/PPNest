"""Sleeveless shoulders stop at the arm, and dataset matching ranks the right garment first."""
import json,unittest
import numpy as np
from PIL import Image,ImageDraw
from model11 import dataset
from outline11 import SLEEVELESS_SHOULDER_CM,cut
from similar11 import garments,similar

def sleeveless_top():
 im=Image.new('1',(500,700));right=[(290,60),(410,120),(400,270),(400,420),(440,620)]
 ImageDraw.Draw(im).polygon(right+[(500-x,y) for x,y in reversed(right)],fill=1)
 return np.asarray(im)

class Similar(unittest.TestCase):
 def test_sleeveless_shoulder(self):
  d=cut(sleeveless_top(),'Top');front=d['pattern']['panels']['front']
  self.assertFalse(d['evidence']['outline']['sleeves'])
  self.assertAlmostEqual(front['vertices'][2][0],SLEEVELESS_SHOULDER_CM)
  self.assertGreater(front['vertices'][3][0],SLEEVELESS_SHOULDER_CM)
 def test_own_pattern_ranks_first(self):
  row=garments()[0][0];found=similar(json.loads((dataset/'train'/row['id']/'pattern.json').read_text()))
  self.assertEqual(found['matches'][0]['similarity'],1.)
 def test_sleeveless_matches_are_sleeveless(self):
  d=cut(sleeveless_top(),'Top');d['evidence']['structure']=dict(category='Top')
  matches=similar(d)['matches']
  self.assertEqual(len(matches),3)
  self.assertTrue(all(m['category']=='Top' and 'Sleeves' not in m['parts'] for m in matches))
if __name__=='__main__':unittest.main()
